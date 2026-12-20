begin;
set local lock_timeout='4s';
alter table autostat_private.ai_queue drop constraint ai_queue_kind_check,
 add constraint ai_queue_kind_check check(kind in ('auto','visit','receipt','paper','fishka','ukrnafta'));
create or replace function public.photo_counts(car uuid) returns jsonb
 language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_object_agg(expense_id,jsonb_array_length(images)),'{}'::jsonb)
 from autostat_private.event_files where owner_id=auth.uid() and vehicle=car
$$;
revoke all on function public.photo_counts(uuid) from public,anon;
grant execute on function public.photo_counts(uuid) to authenticated;
create or replace function public.ai_tasks(op text,j uuid default null,car uuid default null,mode text default null,
 photos jsonb default null,entry jsonb default null,pair text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a uuid:=auth.uid(); q autostat_private.ai_queue; last_seen timestamptz;
begin
 if a is null then raise insufficient_privilege; end if;
 if op='pair' then
   update autostat_private.ai_device set owner_id=a,pair_hash=null
   where owner_id is null and pair_hash=encode(sha256(convert_to(pair,'UTF8')),'hex');
   if not found then raise insufficient_privilege; end if;
 end if;
 select seen into last_seen from autostat_private.ai_device where owner_id=a for update;
 if not found then return '{"paired":false}'; end if;
 delete from autostat_private.ai_queue where owner_id=a and state not in ('review','queued','running') and created<now()-interval '24 hours';
 if op='submit' then
   if (select coalesce(sum(pg_column_size(images)),0) from autostat_private.event_files where owner_id=a)>60000000 then raise exception 'Pilot quota'; end if;
   if length(entry->>'explanation')>1500 then raise exception 'Too long'; end if;
   if jsonb_typeof(photos) is distinct from 'array' or jsonb_array_length(photos) not between 1 and (case when mode='auto' then 8 when mode='visit' then 3 else 1 end)
     or octet_length(photos::text)>(case when mode='auto' then 6900000 else 2600000 end) or exists(select from jsonb_array_elements(photos) t(v)
       where jsonb_typeof(v)<>'string' or length(v::text)<30 or (mode='auto' and length(v::text)>860000))
     or (select coalesce(sum(case when kind='auto' then jsonb_array_length(images) else 1 end),0) from autostat_private.ai_queue where owner_id=a and state not in ('applied','cancelled')) + (case when mode='auto' then jsonb_array_length(photos) else 1 end)>8
     or not exists(select from public.vehicles where owner_id=a and vehicle_id=car and active)
     then raise exception 'Invalid upload' using errcode='22023'; end if;
   insert into autostat_private.ai_queue(owner_id,id,vehicle,kind,images,attach_only,explanation) values(a,j,car,mode,photos,coalesce((entry->>'attach')::boolean,false),entry->>'explanation') on conflict do nothing;
 elsif op='draft' then
   update autostat_private.ai_queue set draft=entry where owner_id=a and vehicle=car and id=j and state='review'
    and jsonb_typeof(entry)='object' and octet_length(entry::text)<=128000 and entry->>'id'=j::text
    and entry->>'kind'=(case when kind='receipt' then 'expense' when kind='visit' then 'visit' else 'fuel' end);
   if not found then raise exception 'Conflict' using errcode='PT409'; end if;
 elsif op='attach' then
   select * into strict q from autostat_private.ai_queue where owner_id=a and id=j and vehicle=car for update;
   if q.state='applied' and q.attached_to=entry->>'id' then return '{"paired":true,"attached":true}'; end if;
   if q.state not in ('review','failed') or q.images is null then raise exception 'Conflict' using errcode='PT409'; end if;
   perform 1 from public.expenses e where e.owner_id=a and e.vehicle_id=car and e.id=entry->>'id'
     and e.version=(entry->>'version')::int and
     ((q.kind='visit' and e.kind in ('visit','service')) or (q.kind in ('receipt','auto') and e.kind<>'mileage') or (q.kind in ('fishka','paper','ukrnafta') and e.kind='fuel'))
     and exists(select from public.vehicles where owner_id=a and vehicle_id=car and active) for update;
   if not found then raise exception 'Conflict' using errcode='PT409'; end if;
   insert into autostat_private.event_files as f(owner_id,vehicle,expense_id,images)
     values(a,car,entry->>'id',q.images)
     on conflict(owner_id,vehicle,expense_id) do update set images=f.images||
       coalesce((select jsonb_agg(img order by ord) from jsonb_array_elements(excluded.images) with ordinality t(img,ord)
       where not f.images @> jsonb_build_array(img)),'[]'::jsonb);
   update autostat_private.ai_queue set state='applied',attached_to=entry->>'id',draft=null,images=null,explanation=null,result=null where id=j;
 elsif op in ('apply','cancel') then
   select * into strict q from autostat_private.ai_queue where owner_id=a and id=j and vehicle=car for update;
   if op='cancel' then
     update autostat_private.ai_queue set draft=null,images=null,explanation=null,result=null,state='cancelled' where id=j and state<>'applied';
   elsif not q.attach_only and q.state='review' and entry->>'id'=j::text and entry->>'kind'=(case when q.kind='receipt' then 'expense' when q.kind='visit' then 'visit' else 'fuel' end)
     and exists(select from public.vehicles where owner_id=a and vehicle_id=car and active) then
     perform public.write_event(car,entry,0);
     insert into autostat_private.event_files(owner_id,vehicle,expense_id,images)
      values(a,car,j::text,q.images);
     update autostat_private.ai_queue set state='applied',draft=null,images=null,explanation=null,result=null where id=j;
   elsif q.state<>'applied' then raise exception 'Conflict' using errcode='PT409'; end if;
 end if;
 return jsonb_build_object('paired',true,'online',coalesce(last_seen>now()-interval '3 minutes',false),
 'jobs',coalesce((select jsonb_agg(jsonb_build_object('id',id,'mode',kind,'attach',attach_only,'state',state,'result',result,'draft',draft,'explanation',explanation) order by created)
 from autostat_private.ai_queue where owner_id=a and vehicle=car and state not in ('applied','cancelled')),'[]'));
end $$;

create or replace function public.ai_work(token text,j uuid default null,ticket uuid default null,answer jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a uuid; q autostat_private.ai_queue;
 g jsonb; idx int; used int[]:='{}'; pages jsonb; first_group boolean:=true;
begin
 update autostat_private.ai_device set seen=now() where secret_hash=encode(sha256(convert_to(token,'UTF8')),'hex')
 and owner_id is not null returning owner_id into a;
 if a is null then raise insufficient_privilege; end if;
 delete from autostat_private.ai_queue where owner_id=a and state not in ('review','queued','running') and created<now()-interval '24 hours';
 if j is not null then
   if jsonb_typeof(answer) is distinct from 'object' or octet_length(answer::text)>64000 then raise exception 'Invalid result'; end if;
   select * into q from autostat_private.ai_queue where id=j and owner_id=a and lease=ticket
     and state='running' and until_at>now() for update;
   if not found then raise exception 'Lease expired' using errcode='PT409'; end if;
   if q.kind='auto' and not answer?'error' then
     -- Split only after validating the lease. Every input must be accounted for exactly once.
     for g in select value from jsonb_array_elements(answer->'groups') loop
       if coalesce(g->>'mode','') not in ('visit','receipt','paper','fishka','ukrnafta')
          or (g->'doc'->>'kind') is distinct from (case g->>'mode' when 'visit' then 'visit' when 'receipt' then 'expense' else 'fuel' end)
          or coalesce(jsonb_array_length(g->'pages'),0) not between 1 and 3 then
          raise exception 'Invalid group' using errcode='22023';
       end if;
       pages:='[]';
       for idx in select value::int from jsonb_array_elements_text(g->'pages') loop
         if idx is null or idx<0 or idx>=jsonb_array_length(q.images) or idx=any(used) then
           raise exception 'Invalid page' using errcode='22023';
         end if;
         used:=array_append(used,idx);
         pages:=pages||jsonb_build_array(q.images->idx);
       end loop;
       if first_group then
         update autostat_private.ai_queue set kind=g->>'mode',images=pages,result=g->'doc',
           state='review',lease=null,until_at=null where id=j;
         first_group:=false;
       else
         insert into autostat_private.ai_queue(owner_id,vehicle,id,kind,images,result,state,explanation,created)
           values(a,q.vehicle,gen_random_uuid(),g->>'mode',pages,g->'doc','review',q.explanation,clock_timestamp());
       end if;
     end loop;
     if cardinality(used)<>jsonb_array_length(q.images) then raise exception 'Missing page' using errcode='22023'; end if;
     return '{}';
   end if;
   update autostat_private.ai_queue set result=answer,state=case when answer?'error' then 'failed' else 'review' end
   where id=j and owner_id=a and lease=ticket and state='running' and until_at>now();
   if not found then raise exception 'Lease expired' using errcode='PT409'; end if;
   return '{}';
 end if;
 update autostat_private.ai_queue set state='failed' where owner_id=a and state='running' and until_at<=now() and tries>=3;
 select * into q from autostat_private.ai_queue where owner_id=a and (state='queued' or (state='running' and until_at<=now()))
 order by created limit 1 for update skip locked;
 if not found then return '{}'; end if;
 update autostat_private.ai_queue set lease=gen_random_uuid(),until_at=now()+interval '12 minutes',state='running',tries=tries+1
 where id=q.id returning * into q;
 return jsonb_build_object('id',q.id,'ticket',q.lease,'mode',q.kind,'photos',q.images,'explanation',q.explanation);
end $$;
revoke all on function public.ai_tasks(text,uuid,uuid,text,jsonb,jsonb,text),public.ai_work(text,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.ai_tasks(text,uuid,uuid,text,jsonb,jsonb,text) to authenticated;
grant execute on function public.ai_work(text,uuid,uuid,jsonb) to anon;

notify pgrst,'reload schema';
commit;
select to_regprocedure('public.photo_counts(uuid)') is not null as photos,
 position('Missing page' in pg_get_functiondef('public.ai_work(text,uuid,uuid,jsonb)'::regprocedure))>0 as grouping;
