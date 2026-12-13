begin;
set local lock_timeout='5s';
alter table public.expenses
  drop constraint expenses_kind_check,
  drop constraint current_expense_kind,
  add constraint current_expense_kind check(kind in ('expense','parts','visit','fuel','mileage')),
  add constraint mileage_fields check(kind <> 'mileage' or
    (paid is null and category is null and source is null and occurred_on is not null and odometer_km is not null));

create or replace function public.write_event(p_vehicle uuid,p_event jsonb,p_version integer)
returns void language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid();
  eid text:=p_event->>'id';
  k text:=p_event->>'kind';
  prev text;
begin
  if actor is null or not exists(select from public.vehicles where owner_id=actor and vehicle_id=p_vehicle)
    then raise insufficient_privilege; end if;
  if jsonb_typeof(p_event) is distinct from 'object' or octet_length(p_event::text)>262144
    or p_version is null or p_version<0 then raise exception 'Invalid payload' using errcode='22023'; end if;
  if p_version>0 then
    select kind into prev from public.expenses where owner_id=actor and vehicle_id=p_vehicle
      and id=eid and version=p_version for update;
    if not found then raise exception 'Version conflict' using errcode='PT409'; end if;
    if k is distinct from prev and (prev in ('fuel','mileage') or k='mileage')
      then raise exception 'Locked type' using errcode='22023'; end if;
  end if;
  if k='mileage' then
    if p_event-array['id','kind','date','odometer_km'] <> '{}'
      or coalesce(eid,'') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      or coalesce(p_event->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or jsonb_typeof(p_event->'odometer_km') is distinct from 'number'
      or p_event->>'odometer_km' !~ '^[0-9]{1,9}$'
      then raise exception 'Invalid mileage' using errcode='22023'; end if;
    if p_version=0 then
      insert into public.expenses(owner_id,vehicle_id,id,kind,title,status,occurred_on,odometer_km)
      values(actor,p_vehicle,eid,k,'Пробіг','Підтверджено',(p_event->>'date')::date,(p_event->>'odometer_km')::integer);
    else
      update public.expenses set occurred_on=(p_event->>'date')::date,
        odometer_km=(p_event->>'odometer_km')::integer,version=version+1
        where owner_id=actor and vehicle_id=p_vehicle and id=eid;
    end if;
  else
    perform autostat_private.store_event(actor,p_vehicle,p_event,p_version);
  end if;
end $$;
notify pgrst, 'reload schema';
commit;
