-- CHAT-03. Only bounded pairs of journal ids and versions may travel with a turn.
begin;
set local lock_timeout='4s';
create or replace function public.chat_history(car uuid, changes jsonb default '[]', since text default '')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 a uuid:=auth.uid(); op jsonb; tid uuid; batch jsonb; stamp text; output jsonb;
begin
 if a is null or not exists(select from public.vehicles where owner_id=a and vehicle_id=car and active)
 then raise insufficient_privilege; end if;
 if jsonb_typeof(changes)<>'array' or jsonb_array_length(changes)>60 or octet_length(changes::text)>600000
 then raise exception 'Invalid changes'; end if;
 perform pg_advisory_xact_lock(hashtextextended(a::text||car::text,16));
 for op in select value from jsonb_array_elements(changes) loop
  tid:=(op->>'id')::uuid;
  if op->>'remove'='true' then
   insert into autostat_private.chat_threads(owner_id,vehicle,thread,removed) values(a,car,tid,true)
   on conflict(owner_id,vehicle,thread) do update set turns='[]',removed=true,changed=clock_timestamp();
   continue;
  end if;
  batch:=op->'turns';
  if jsonb_array_length(batch) is null or jsonb_array_length(batch) not between 1 and 60
   or exists(select from jsonb_array_elements(batch) x where
     (jsonb_typeof(x->'text')='string' and length(x->>'text')<=600 and (x->>'id')::uuid is not null
      and jsonb_typeof(x->'time')='number' and (x->>'time')::bigint between 0 and 8640000000000000
      and coalesce(jsonb_typeof(x->'answer'),'string')='string' and coalesce(jsonb_typeof(x->'task'),'string')='string'
      and (x-'id'-'text'-'time'-'updated'-'answer'-'task'-'photos'-'files'-'matches')='{}'::jsonb
      and (not x?'matches' or (
        jsonb_typeof(x->'matches')='array' and jsonb_array_length(x->'matches')<=50
        and not exists(select from jsonb_array_elements(x->'matches') m where
          (jsonb_typeof(m)='array' and jsonb_array_length(m)=2 and jsonb_typeof(m->0)='string'
           and length(m->>0) between 1 and 100 and jsonb_typeof(m->1)='number'
           and (m->>1) ~ '^[1-9][0-9]{0,15}$') is not true)
        and (select count(distinct m->>0) from jsonb_array_elements(x->'matches') m)=jsonb_array_length(x->'matches')))
      and coalesce(jsonb_typeof(x->'files'),'number')='number' and coalesce(jsonb_typeof(x->'photos'),'number')='number'
      and coalesce(jsonb_typeof(x->'updated'),'number')='number' and octet_length(x::text)<=6000) is not true)
   then raise exception 'Invalid turns'; end if;
  insert into autostat_private.chat_threads(owner_id,vehicle,thread) values(a,car,tid) on conflict do nothing;
  update autostat_private.chat_threads c set changed=clock_timestamp(),turns=(
   select jsonb_agg(v order by (v->>'time')::bigint,v->>'id') from (
    select v from (
     select distinct on (x->>'id') x as v
     from jsonb_array_elements(c.turns||batch) with ordinality as e(x,n)
     order by x->>'id', coalesce((x->>'updated')::bigint,0) desc,n
    ) unique_turns order by (v->>'time')::bigint desc,v->>'id' desc limit 60
   ) recent
  ) where c.owner_id=a and c.vehicle=car and c.thread=tid and not c.removed;
 end loop;
 if jsonb_array_length(changes)>0 then
  update autostat_private.chat_threads set removed=true,turns='[]',changed=clock_timestamp()
  where owner_id=a and vehicle=car and thread in (
   select thread from autostat_private.chat_threads where owner_id=a and vehicle=car and not removed
   order by (turns->-1->>'time')::bigint desc,thread offset 30);
 end if;
 select coalesce(max(changed)::text,'empty') into stamp from autostat_private.chat_threads where owner_id=a and vehicle=car;
 if since=stamp and jsonb_array_length(changes)=0 then return jsonb_build_object('stamp',stamp); end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',thread,'turns',turns) order by (turns->-1->>'time')::bigint desc,thread),'[]')
 into output from autostat_private.chat_threads where owner_id=a and vehicle=car and not removed;
 return jsonb_build_object('stamp',stamp,'threads',output);
end $$;
revoke all on function public.chat_history(uuid,jsonb,text) from public,anon;
grant execute on function public.chat_history(uuid,jsonb,text) to authenticated;
commit;
select has_function_privilege('authenticated','public.chat_history(uuid,jsonb,text)','execute') as chat_sync,
 not has_function_privilege('anon','public.chat_history(uuid,jsonb,text)','execute') as anon_blocked;
