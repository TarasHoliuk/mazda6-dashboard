-- Requires a private vehicle-photos bucket with a 2 MiB limit and image/webp only.
begin;
create function public.import_events(p_vehicle uuid,p_count bigint,p_rows jsonb)
returns integer language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); e jsonb;
begin
 if actor is null then raise insufficient_privilege; end if;
 perform 1 from public.vehicles where owner_id=actor and vehicle_id=p_vehicle for update;
 if not found then raise insufficient_privilege; end if;
 if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 500
 then raise exception 'Invalid batch' using errcode='22023'; end if;
 if p_count is distinct from (select count(*) from public.expenses where owner_id=actor and vehicle_id=p_vehicle)
 then raise exception 'Journal changed' using errcode='PT409'; end if;
 for e in select value from jsonb_array_elements(p_rows) loop
   perform public.write_event(p_vehicle,e,0);
 end loop;
 return jsonb_array_length(p_rows);
end $$;
revoke all on function public.import_events(uuid,bigint,jsonb) from public,anon;
grant execute on function public.import_events(uuid,bigint,jsonb) to authenticated;

create policy cover_read on storage.objects for select to authenticated using
(bucket_id='vehicle-photos' and split_part(name,'/',1)=(select auth.uid())::text);
create policy cover_delete on storage.objects for delete to authenticated using
(bucket_id='vehicle-photos' and split_part(name,'/',1)=(select auth.uid())::text);
create policy cover_insert on storage.objects for insert to authenticated with check
(bucket_id='vehicle-photos' and exists(select 1 from public.vehicles v where v.owner_id=(select auth.uid())
 and storage.objects.name=v.owner_id::text||'/'||v.vehicle_id::text||'/cover.webp'));
create policy cover_update on storage.objects for update to authenticated using
(bucket_id='vehicle-photos' and split_part(name,'/',1)=(select auth.uid())::text)
with check (bucket_id='vehicle-photos' and exists(select 1 from public.vehicles v where v.owner_id=(select auth.uid())
 and storage.objects.name=v.owner_id::text||'/'||v.vehicle_id::text||'/cover.webp'));
notify pgrst, 'reload schema';
commit;
