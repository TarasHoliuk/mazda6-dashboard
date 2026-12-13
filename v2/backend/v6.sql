begin;
set local lock_timeout='5s';
alter table public.vehicles
 add column make varchar(48),
 add column model varchar(48),
 add column year integer check(year between 1886 and 9999),
 add column vin text check(vin ~ '^[A-HJ-NPR-Z0-9]{17}$'),
 add column plate varchar(20),
 add column active boolean not null default true,
 add column revision integer not null default 1;

create function public.save_vehicle(p_id uuid,p_revision integer,p_car jsonb,p_initial jsonb)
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
 return car;
end $$;
revoke all on function public.save_vehicle(uuid,integer,jsonb,jsonb) from public,anon;
grant execute on function public.save_vehicle(uuid,integer,jsonb,jsonb) to authenticated;
notify pgrst, 'reload schema';
commit;
