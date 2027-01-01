-- DRIVE-02. A journal transaction only writes a local marker. The worker holds
-- NO KEY UPDATE on the grant, compatible with the marker's FK (KEY SHARE).
begin;
set local lock_timeout='4s';
create table autostat_private.drive_pending (
  owner_id uuid primary key,
  provider text not null default 'google-drive' check (provider='google-drive'),
  ticket uuid not null default gen_random_uuid(),
  ready_at timestamptz not null default (clock_timestamp()+interval '15 seconds'),
  foreign key (owner_id,provider) references autostat_private.cloud_exports on delete cascade
);
alter table autostat_private.drive_pending enable row level security;
revoke all on autostat_private.drive_pending from public,anon,authenticated;

create function autostat_private.queue_drive() returns trigger
language plpgsql security definer set search_path='' as $$
declare actor uuid := case when tg_op='DELETE' then old.owner_id else new.owner_id end;
begin
  perform 1 from autostat_private.cloud_exports
    where owner_id=actor and provider='google-drive' for key share;
  if found then
    insert into autostat_private.drive_pending(owner_id) values(actor)
      on conflict(owner_id) do update set ticket=excluded.ticket,ready_at=excluded.ready_at;
  end if;
  return null;
end $$;
revoke all on function autostat_private.queue_drive() from public,anon,authenticated;
create trigger queue_drive after insert or update or delete on public.expenses
  for each row execute function autostat_private.queue_drive();
create trigger queue_drive after insert or update of active,vehicle_name or delete on public.vehicles
  for each row execute function autostat_private.queue_drive();

-- Failed manual and nightly runs are also retried outside the nightly window.
create or replace view autostat_private.due_exports as
 select e.owner_id,e.provider,coalesce(p.ready_at,e.attempted,'-infinity') as priority
 from autostat_private.cloud_exports e
 left join autostat_private.drive_pending p using(owner_id,provider)
 where e.provider='google-drive' and (
   (e.failed and e.attempted < now()-interval '9 minutes')
   or (not e.failed and (
     p.ready_at <= now()
     or (e.last_success is null and e.attempted is null)
     or (p.owner_id is null and extract(hour from now() at time zone 'Europe/Kyiv')=23
         and (e.last_success at time zone 'Europe/Kyiv')::date < (now() at time zone 'Europe/Kyiv')::date)
   )));
revoke all on autostat_private.due_exports from public,anon,authenticated;
-- Keep the existing Vault-backed pg_net command unchanged.
do $$
declare id bigint;
begin
  select jobid into strict id from cron.job where jobname='vidmitka-export'
    and active and command like '%drive-sync%' and command like '%due_exports%';
  perform cron.alter_job(id,schedule:='* * * * *');
end $$;
commit;
