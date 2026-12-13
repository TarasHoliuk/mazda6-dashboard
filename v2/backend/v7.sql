begin;
create function public.delete_vehicle(p_id uuid,p_revision integer,p_count bigint)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid();
begin
  if actor is null then raise insufficient_privilege; end if;
  perform 1 from public.vehicles
    where owner_id=actor and vehicle_id=p_id and revision=p_revision for update;
  if not found then raise exception 'Vehicle changed' using errcode='PT409'; end if;
  if p_count is distinct from (select count(*) from public.expenses where owner_id=actor and vehicle_id=p_id)
    then raise exception 'Journal changed' using errcode='PT409'; end if;
  delete from autostat_private.auto_ledgers where owner_id=actor and vehicle_id=p_id;
  delete from public.vehicles where owner_id=actor and vehicle_id=p_id;
end $$;
revoke all on function public.delete_vehicle(uuid,integer,bigint) from public,anon;
grant execute on function public.delete_vehicle(uuid,integer,bigint) to authenticated;
notify pgrst, 'reload schema';
commit;
