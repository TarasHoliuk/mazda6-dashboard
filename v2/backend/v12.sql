-- Apply after v11. No worker is enabled by this migration.
begin;
set local lock_timeout='3s';
alter table public.fuel_entries add column fuel_type text check(length(fuel_type) between 1 and 100),
 add column gross_uah numeric check(gross_uah>0 and gross_uah<=999999999.99 and gross_uah=round(gross_uah,2));

alter function autostat_private.store_event(uuid,uuid,jsonb,int,boolean) rename to store_base_event;
create function autostat_private.store_event(actor uuid,car uuid,e jsonb,rev int,legacy boolean default false)
returns void language plpgsql set search_path='' as $$
declare
 t text; g numeric; old_paid numeric;
begin
 if e->>'kind'='fuel' then
   if rev>0 then
     select f.fuel_type,f.gross_uah,x.paid into t,g,old_paid
     from public.fuel_entries f join public.expenses x
       on (x.owner_id,x.vehicle_id,x.id)=(f.owner_id,f.vehicle_id,f.expense_id)
     where f.owner_id=actor and f.vehicle_id=car and f.expense_id=e->>'id' for update of x;
   end if;
   if e?'fuel_type' then
     if jsonb_typeof(e->'fuel_type') not in ('string','null') then raise exception 'fuel_type' using errcode='22023'; end if;
     t:=nullif(trim(e->>'fuel_type'),'');
   end if;
   if e?'gross_uah' then
     if jsonb_typeof(e->'gross_uah') not in ('number','null') then raise exception 'gross' using errcode='22023'; end if;
     g:=(e->>'gross_uah')::numeric;
   elsif g is not null and old_paid is distinct from (e->>'paid')::numeric then
     raise exception 'Refresh client' using errcode='PT409';
   end if;
   if g<(e->>'paid')::numeric then raise exception 'discount' using errcode='22023'; end if;
   e:=e-'fuel_type'-'gross_uah';
 end if;
 perform autostat_private.store_base_event(actor,car,e,rev,legacy);
 if t is not null or g is not null then
   update public.fuel_entries set fuel_type=t,gross_uah=g where owner_id=actor and vehicle_id=car and expense_id=e->>'id';
 end if;
end $$;
revoke all on function autostat_private.store_event(uuid,uuid,jsonb,int,boolean) from public,anon,authenticated;

create table autostat_private.ai_device(
 secret_hash text primary key check(secret_hash ~ '^[a-f0-9]{64}$'),
 pair_hash text unique, owner_id uuid unique references auth.users on delete cascade,
 seen timestamptz
);
create table autostat_private.ai_queue(
 owner_id uuid not null references autostat_private.ai_device(owner_id) on delete cascade,
 vehicle uuid not null, id uuid primary key, kind text not null check(kind in ('fishka','ukrnafta','paper','visit')),
 attach_only boolean not null default false, attached_to text, draft jsonb, explanation text, created timestamptz not null default now(), images jsonb, result jsonb,
 lease uuid, until_at timestamptz, tries int not null default 0,
 state text not null default 'queued',
 foreign key(owner_id,vehicle) references public.vehicles(owner_id,vehicle_id) on delete cascade
);
alter table autostat_private.ai_device enable row level security;
alter table autostat_private.ai_queue enable row level security;
revoke all on autostat_private.ai_device,autostat_private.ai_queue from public,anon,authenticated;

-- Keep attachments across edits. The parent expense owns their lifetime.
create table autostat_private.event_files(
 owner_id uuid, vehicle uuid, expense_id text, images jsonb not null,
 primary key(owner_id,vehicle,expense_id),
 foreign key(owner_id,vehicle,expense_id) references public.expenses on delete cascade
);
alter table autostat_private.event_files enable row level security;
revoke all on autostat_private.event_files from public,anon,authenticated;
create function public.event_photos(car uuid,item text) returns jsonb
 language sql stable security definer set search_path='' as $$
 select coalesce(
 (select images from autostat_private.event_files where owner_id=auth.uid() and vehicle=car and expense_id=item),
 (select images from autostat_private.ai_queue where owner_id=auth.uid() and vehicle=car and id::text=item and state in ('review','failed')),
 '[]'::jsonb)
$$;
revoke all on function public.event_photos(uuid,text) from public,anon;
grant execute on function public.event_photos(uuid,text) to authenticated;

create function public.ai_tasks(op text,j uuid default null,car uuid default null,mode text default null,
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
   if jsonb_typeof(photos) is distinct from 'array' or jsonb_array_length(photos) not between 1 and (case when mode='visit' then 3 else 1 end)
     or octet_length(photos::text)>2600000 or exists(select from jsonb_array_elements(photos) t(v)
       where jsonb_typeof(v)<>'string' or length(v::text)<30)
     or (select count(*) from autostat_private.ai_queue where owner_id=a and state not in ('applied','cancelled'))>=8
     or not exists(select from public.vehicles where owner_id=a and vehicle_id=car and active)
     then raise exception 'Invalid upload' using errcode='22023'; end if;
   insert into autostat_private.ai_queue(owner_id,id,vehicle,kind,images,attach_only,explanation) values(a,j,car,mode,photos,coalesce((entry->>'attach')::boolean,false),entry->>'explanation') on conflict do nothing;
 elsif op='draft' then
   update autostat_private.ai_queue set draft=entry where owner_id=a and vehicle=car and id=j and state='review'
    and jsonb_typeof(entry)='object' and octet_length(entry::text)<=128000 and entry->>'id'=j::text
    and entry->>'kind'=(case when kind='visit' then 'visit' else 'fuel' end);
   if not found then raise exception 'Conflict' using errcode='PT409'; end if;
 elsif op='attach' then
   select * into strict q from autostat_private.ai_queue where owner_id=a and id=j and vehicle=car for update;
   if q.state='applied' and q.attached_to=entry->>'id' then return '{"paired":true,"attached":true}'; end if;
   if q.state not in ('review','failed') or q.images is null then raise exception 'Conflict' using errcode='PT409'; end if;
   perform 1 from public.expenses e where e.owner_id=a and e.vehicle_id=car and e.id=entry->>'id'
     and e.version=(entry->>'version')::int and
     ((q.kind='visit' and e.kind in ('visit','service')) or (q.kind<>'visit' and e.kind='fuel'))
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
   elsif not q.attach_only and q.state='review' and entry->>'id'=j::text and entry->>'kind'=(case when q.kind='visit' then 'visit' else 'fuel' end)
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

create function public.ai_work(token text,j uuid default null,ticket uuid default null,answer jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a uuid; q autostat_private.ai_queue;
begin
 update autostat_private.ai_device set seen=now() where secret_hash=encode(sha256(convert_to(token,'UTF8')),'hex')
 and owner_id is not null returning owner_id into a;
 if a is null then raise insufficient_privilege; end if;
 delete from autostat_private.ai_queue where owner_id=a and state not in ('review','queued','running') and created<now()-interval '24 hours';
 if j is not null then
   if jsonb_typeof(answer) is distinct from 'object' or octet_length(answer::text)>64000 then raise exception 'Invalid result'; end if;
   update autostat_private.ai_queue set result=answer,state=case when answer?'error' then 'failed' else 'review' end
   where id=j and owner_id=a and lease=ticket and state='running' and until_at>now();
   if not found then raise exception 'Lease expired' using errcode='PT409'; end if;
   return '{}';
 end if;
 update autostat_private.ai_queue set state='failed' where owner_id=a and state='running' and until_at<=now() and tries>=3;
 select * into q from autostat_private.ai_queue where owner_id=a and (state='queued' or (state='running' and until_at<=now()))
 order by created limit 1 for update skip locked;
 if not found then return '{}'; end if;
 update autostat_private.ai_queue set lease=gen_random_uuid(),until_at=now()+interval '5 minutes',state='running',tries=tries+1
 where id=q.id returning * into q;
 return jsonb_build_object('id',q.id,'ticket',q.lease,'mode',q.kind,'photos',q.images,'explanation',q.explanation);
end $$;
revoke all on function public.ai_tasks(text,uuid,uuid,text,jsonb,jsonb,text),public.ai_work(text,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.ai_tasks(text,uuid,uuid,text,jsonb,jsonb,text) to authenticated;
grant execute on function public.ai_work(text,uuid,uuid,jsonb) to anon;
create or replace function autostat_private.snapshot(uid uuid)
returns table(id uuid,label text,items json) language sql stable set search_path='' as $$
 select v.vehicle_id,v.vehicle_name,coalesce((
 select json_agg(json_build_object(
  'date',coalesce(e.occurred_on::text,e.partial_date),'kind',e.kind,'title',e.title,
  'category',e.category,'source',e.source,'paid',e.paid,'status',e.status,'note',e.note,
  'odometer_km',e.odometer_km,'station',f.station,'liters',f.liters,'fuel_type',f.fuel_type,'gross_uah',f.gross_uah,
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

notify pgrst,'reload schema';
commit;
