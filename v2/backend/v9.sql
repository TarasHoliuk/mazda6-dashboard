begin;
set local lock_timeout='5s';
create function autostat_private.validate_car_ids() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op='INSERT' or new.plate is distinct from old.plate then
   new.plate:=translate(regexp_replace(upper(new.plate),'[[:space:]‐‑–—-]','','g'),'АВЕКМНОРСТІХУ','ABEKMHOPCTIXY');
   if new.plate !~ '^(([ABCEHIKMOPTX]{2}|DI|PD|ED|DC)[0-9]{4}([ABCEHIKMOPTX]{2}|[UQZY][A-Z])|(0[1-9]|1[0-9]|2[0-7]|T[0-9])[ABCEHIKMOPTX]{2}[0-9]{4})$'
   then raise exception 'Invalid plate' using errcode='22023'; end if;
 end if;
 if (tg_op='INSERT' or new.vin is distinct from old.vin) and new.vin !~ '^[A-HJ-NPR-Z0-9]{13}[0-9]{4}$'
 then raise exception 'Invalid VIN' using errcode='22023'; end if;
 return new;
end $$;
create trigger validate_car_ids before insert or update of plate,vin on public.vehicles
for each row execute function autostat_private.validate_car_ids();
commit;
