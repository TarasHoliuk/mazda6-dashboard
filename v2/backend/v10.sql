begin;
create extension if not exists pg_cron;
create extension if not exists pg_net;
create extension if not exists supabase_vault;
create extension if not exists pgcrypto with schema extensions;
create table autostat_private.chat_links (
 owner_id uuid primary key references auth.users(id) on delete cascade,
 issuer text not null, client_id text not null, subject text not null,
 unique(issuer,client_id,subject)
);
create table autostat_private.link_requests (
 owner_id uuid primary key references auth.users(id) on delete cascade,
 state text not null unique, browser text not null, verifier text not null,
 nonce text not null, expires timestamptz not null
);
alter table autostat_private.chat_links enable row level security;
alter table autostat_private.link_requests enable row level security;
revoke all on autostat_private.chat_links,autostat_private.link_requests from public,anon,authenticated;
create table autostat_private.cloud_exports (
 owner_id uuid references auth.users(id) on delete cascade,
 provider text not null,
 encrypted_token bytea not null,
 last_success timestamptz,
 file_count int,
 attempted timestamptz,
 failed boolean not null default false,
 primary key(owner_id,provider)
);
alter table autostat_private.cloud_exports enable row level security;
revoke all on autostat_private.cloud_exports from public,anon,authenticated;
-- Dedicated random keys, never embed their values in cron commands.
do $$ begin
 perform vault.create_secret(gen_random_uuid()::text || gen_random_uuid()::text,'vidmitka_cron');
 perform vault.create_secret(gen_random_uuid()::text || gen_random_uuid()::text,'vidmitka_cipher');
end $$;

-- One snapshot for all active cars. Keep child order consistent with the web journal.
create function autostat_private.snapshot(uid uuid)
returns table(id uuid,label text,items json) language sql stable set search_path='' as $$
 select v.vehicle_id,v.vehicle_name,coalesce((
 select json_agg(json_build_object(
  'date',coalesce(e.occurred_on::text,e.partial_date),'kind',e.kind,'title',e.title,
  'category',e.category,'source',e.source,'paid',e.paid,'status',e.status,'note',e.note,
  'odometer_km',e.odometer_km,'station',f.station,'liters',f.liters,
  'tags',array(select tag from public.expense_tags where (owner_id,vehicle_id,expense_id)=(uid,v.vehicle_id,e.id) order by ord),
  'comments',array(select body from public.expense_comments where (owner_id,vehicle_id,expense_id)=(uid,v.vehicle_id,e.id) order by ord),
  'parts',array(select json_build_object('name',name,'quantity',quantity,'unit',unit,'unit_price_uah',unit_price_uah,'amount_uah',amount_uah) from public.expense_parts where (owner_id,vehicle_id,expense_id)=(uid,v.vehicle_id,e.id) order by ord),
  'visit',case when s.expense_id is not null then json_build_object('service',s.service,'description',s.description,
   'labor_total_uah',s.labor_total_uah,'parts_total_uah',s.parts_total_uah,
   'labor',array(select json_build_object('name',name,'amount_uah',amount_uah) from public.service_labor where (owner_id,vehicle_id,expense_id)=(uid,v.vehicle_id,e.id) order by ord)) end
 ) order by e.position) from public.expenses e
 left join public.fuel_entries f on (f.owner_id,f.vehicle_id,f.expense_id)=(e.owner_id,e.vehicle_id,e.id)
 left join public.service_visits s on (s.owner_id,s.vehicle_id,s.expense_id)=(e.owner_id,e.vehicle_id,e.id)
 where e.owner_id=uid and e.vehicle_id=v.vehicle_id),'[]'::json)
 from public.vehicles v where v.owner_id=uid and v.active order by v.vehicle_id
$$;
revoke all on function autostat_private.snapshot(uuid) from public,anon,authenticated;

create view autostat_private.due_exports as
 select owner_id,provider from autostat_private.cloud_exports
 where extract(hour from now() at time zone 'Europe/Kyiv')=23
 and (last_success is null or (last_success at time zone 'Europe/Kyiv')::date < (now() at time zone 'Europe/Kyiv')::date)
 and (attempted is null or attempted < now()-interval '9 minutes');
revoke all on autostat_private.due_exports from public,anon,authenticated;
select cron.schedule('vidmitka-export','*/5 * * * *',$job$
 delete from autostat_private.link_requests where expires < now();
 select net.http_post(
   url:='https://spzppgzviigpkqvnpbea.supabase.co/functions/v1/drive-sync',
   headers:=jsonb_build_object('Content-Type','application/json','X-Job-Key',(select decrypted_secret from vault.decrypted_secrets where name='vidmitka_cron')),
   body:='{"action":"run"}'::jsonb,timeout_milliseconds:=120000)
 where exists(select from autostat_private.due_exports where provider='google-drive')
$job$);
commit;
