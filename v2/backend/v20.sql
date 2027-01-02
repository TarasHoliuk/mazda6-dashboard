-- Passport fields are optional. Older clients that omit the keys preserve them.
begin;
set local lock_timeout='5s';
alter table public.vehicles
 add column engine varchar(100), add column transmission varchar(100), add column variant varchar(100),
 add column care_revision integer not null default 0,
 add column care jsonb not null default '{}'::jsonb;
create or replace function public.save_vehicle(p_id uuid,p_revision integer,p_car jsonb,p_initial jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=auth.uid();
 car uuid:=coalesce(p_id,gen_random_uuid());
 brand text:=nullif(btrim(p_car->>'make'),'');
 series text:=nullif(btrim(p_car->>'model'),'');
 label text:=coalesce(brand||' '||series,nullif(btrim(p_car->>'vehicle_name'),''));
 y integer:=(p_car->>'year')::integer;
 code text:=upper(nullif(btrim(p_car->>'vin'),''));
 reg text:=upper(nullif(btrim(p_car->>'plate'),''));
 tank numeric:=(p_car->>'tank_l')::numeric;
 enabled boolean:=(p_car->>'active')::boolean;
begin
 if actor is null then raise insufficient_privilege; end if;
 if jsonb_typeof(p_car) is distinct from 'object' or label is null or enabled is null
    or y>extract(year from current_date)+1 or (brand is null)<>(series is null)
    or (p_id is null and (brand is null or p_revision is distinct from 0))
    or (p_id is not null and p_initial is not null)
 then raise exception 'Invalid vehicle' using errcode='22023'; end if;
 if p_id is null then
   insert into public.vehicles(owner_id,vehicle_id,vehicle_name,make,model,year,vin,plate,tank_l,active)
   values(actor,car,label,brand,series,y,code,reg,tank,enabled);
   if p_initial is not null then
     perform public.write_event(car,jsonb_build_object('id',gen_random_uuid(),'kind','mileage',
       'date',p_initial->'date','odometer_km',p_initial->'km'),0);
   end if;
 else
   update public.vehicles set vehicle_name=label,make=brand,model=series,year=y,vin=code,
     plate=reg,tank_l=tank,active=enabled,revision=revision+1
   where owner_id=actor and vehicle_id=car and revision=p_revision;
   if not found then raise exception 'Version conflict' using errcode='PT409'; end if;
 end if;
 if p_car ?| array['engine','transmission','variant'] then
   update public.vehicles set
     engine=case when p_car?'engine' then nullif(btrim(p_car->>'engine'),'') else engine end,
     transmission=case when p_car?'transmission' then nullif(btrim(p_car->>'transmission'),'') else transmission end,
     variant=case when p_car?'variant' then nullif(btrim(p_car->>'variant'),'') else variant end
   where owner_id=actor and vehicle_id=car;
 end if;
 return car;
end $$;
revoke all on function public.save_vehicle(uuid,integer,jsonb,jsonb) from public,anon;
grant execute on function public.save_vehicle(uuid,integer,jsonb,jsonb) to authenticated;
-- Serialize per vehicle. Optional visit and plan commit together. Record changes
-- never require a second journal write for recalculation.
create function public.save_care(p_vehicle uuid,p_revision int,p_data jsonb,
  p_event jsonb default null,p_ref text default null,p_version int default null)
returns integer language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); rev int; job jsonb;
begin
 select care_revision into rev from public.vehicles
 where owner_id=actor and vehicle_id=p_vehicle and active for update;
 if not found then raise insufficient_privilege; end if;
 if p_revision is distinct from rev then raise exception 'Version conflict' using errcode='PT409'; end if;
 if jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>250000
    or p_data - array['jobs','advice','report'] <> '{}'
    or jsonb_typeof(p_data->'jobs') is distinct from 'array'
    or jsonb_array_length(p_data->'jobs')>100
    or (p_data?'advice' and jsonb_typeof(p_data->'advice')<>'array')
    or (p_data?'report' and jsonb_typeof(p_data->'report')<>'object')
 then raise exception 'Invalid plan' using errcode='22023'; end if;
 if exists(select from jsonb_array_elements(p_data->'advice') a
     where (jsonb_typeof(a->'id')='string' and jsonb_typeof(a->'text')='string'
     and jsonb_typeof(a->'from')='string' and coalesce(jsonb_typeof(a->'rejected'),'array')='array') is not true)
   or (p_data?'report' and (jsonb_typeof(p_data#>'{report,versions}')='array'
     and jsonb_typeof(p_data#>'{report,findings}')='array' and jsonb_typeof(p_data#>'{report,open}')='array'
     and jsonb_typeof(p_data#>'{report,at}')='string') is not true)
   or exists(select from jsonb_array_elements((p_data#>'{report,versions}')||(p_data#>'{report,findings}')) entry
     where jsonb_typeof(entry)<>'array' or jsonb_typeof(entry->0) is distinct from 'string')
 then raise exception 'Invalid report' using errcode='22023'; end if;
 for job in select value from jsonb_array_elements(p_data->'jobs') loop
   if (jsonb_typeof(job->'name')='string' and length(btrim(job->>'name')) between 1 and 100
       and jsonb_typeof(job->'id')='string' and length(job->>'id') between 1 and 64
       and jsonb_typeof(job->'links')='array' and jsonb_array_length(job->'links')<=500
       and not exists(select from jsonb_each(job) f where
         (f.key in ('km','months','manualKm','warnKm','warnDays') and jsonb_typeof(f.value)<>'number')
         or (f.key in ('manualDate','source','conditions','market','later','read','deferredKey') and jsonb_typeof(f.value)<>'string'))
       and coalesce((job->>'km')::int,1) between 1 and 9999999
       and coalesce((job->>'months')::int,1) between 1 and 600) is not true
   then raise exception 'Invalid task' using errcode='22023'; end if;
 end loop;
 if (select count(distinct value->>'id') from jsonb_array_elements(p_data->'jobs'))<>jsonb_array_length(p_data->'jobs')
 then raise exception 'Duplicate task' using errcode='22023'; end if;
 if p_event is not null then
   if p_event->>'kind' is distinct from 'visit' or p_ref is null or p_event->>'id' is distinct from p_ref
     then raise exception 'Invalid visit' using errcode='22023'; end if;
   perform public.write_event(p_vehicle,p_event,0);
 end if;
 if p_ref is not null then
   perform 1 from public.expenses where owner_id=actor and vehicle_id=p_vehicle and id=p_ref and kind='visit'
     and status='Підтверджено' and occurred_on is not null and version=p_version for share;
   if not found then raise exception 'Visit changed' using errcode='PT409'; end if;
 end if;
 update public.vehicles set care=p_data,care_revision=rev+1 where owner_id=actor and vehicle_id=p_vehicle;
 return rev+1;
end $$;
revoke all on function public.save_care(uuid,int,jsonb,jsonb,text,int) from public,anon;
grant execute on function public.save_care(uuid,int,jsonb,jsonb,text,int) to authenticated;
notify pgrst,'reload schema';
commit;
select to_regprocedure('public.save_care(uuid,int,jsonb,jsonb,text,int)') is not null as ready;
