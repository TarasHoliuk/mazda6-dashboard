-- One-time upgrade, PostgreSQL 15+. Apply as postgres after schema.sql.
-- A second installation aborts before touching the archived table.
begin;
set local lock_timeout = '8s';
create schema autostat_private;
revoke all on schema autostat_private from public, anon, authenticated;
lock table public.auto_ledgers in access exclusive mode;
drop function if exists public.save_expense(uuid,text,jsonb,jsonb);
alter table public.auto_ledgers set schema autostat_private;
revoke all on autostat_private.auto_ledgers from public, anon, authenticated;
drop policy if exists read_own_vehicle on autostat_private.auto_ledgers;

create table public.vehicles (
  owner_id uuid not null references auth.users(id) on delete cascade,
  vehicle_id uuid not null default gen_random_uuid(),
  vehicle_name text not null check (length(btrim(vehicle_name)) between 1 and 100),
  distance_km numeric check (distance_km between 0 and 999999999 and distance_km=round(distance_km,3)),
  tank_l numeric check (tank_l>0 and tank_l<=10000 and tank_l=round(tank_l,3)),
  initial_percent numeric check (initial_percent between 0 and 100),
  final_percent numeric check (final_percent between 0 and 100),
  primary key(owner_id,vehicle_id)
);
create table public.categories (
  owner_id uuid references auth.users(id) on delete cascade,
  name text check (length(name) between 1 and 500),
  primary key(owner_id,name)
);
create table public.payment_sources (
  owner_id uuid references auth.users(id) on delete cascade,
  name text check (length(name) between 1 and 500),
  primary key(owner_id,name)
);
create table public.tags (
  owner_id uuid references auth.users(id) on delete cascade,
  name text check (length(name) between 1 and 100),
  primary key(owner_id,name)
);

-- Money lives here once. Child itemization is descriptive, never extra spending.
create table public.expenses (
  owner_id uuid, vehicle_id uuid, id text,
  position bigint generated always as identity,
  version integer not null default 1 check(version>0),
  kind text not null check (kind in ('expense','fuel','service','visit','parts')),
  occurred_on date, partial_date text,
  title text not null, paid numeric, category text, source text,
  status text not null check(status in ('Підтверджено','На звірку')),
  note text not null default '',
  odometer_km integer check (odometer_km between 0 and 999999999),
  check(num_nonnulls(occurred_on,partial_date)=1),
  check(paid between 0 and 999999999.99 and paid=round(paid,2)),
  primary key(owner_id,vehicle_id,id),
  foreign key(owner_id,vehicle_id) references public.vehicles on delete cascade,
  foreign key(owner_id,category) references public.categories,
  foreign key(owner_id,source) references public.payment_sources
);
create table public.expense_tags (
  owner_id uuid, vehicle_id uuid, expense_id text, ord integer, tag text not null,
  primary key(owner_id,vehicle_id,expense_id,ord),
  unique(owner_id,vehicle_id,expense_id,tag),
  foreign key(owner_id,tag) references public.tags,
  foreign key(owner_id,vehicle_id,expense_id) references public.expenses on delete cascade
);
create table public.expense_comments (
  owner_id uuid, vehicle_id uuid, expense_id text, ord integer, body text not null,
  primary key(owner_id,vehicle_id,expense_id,ord),
  foreign key(owner_id,vehicle_id,expense_id) references public.expenses on delete cascade
);
create table public.fuel_entries (
  owner_id uuid, vehicle_id uuid, expense_id text,
  station text not null, liters numeric not null check(liters>0 and liters<=999999.999 and liters=round(liters,3)),
  primary key(owner_id,vehicle_id,expense_id),
  foreign key(owner_id,vehicle_id,expense_id) references public.expenses on delete cascade
);
create table public.service_visits (
  owner_id uuid, vehicle_id uuid, expense_id text,
  service text not null, description text not null,
  labor_total_uah numeric, parts_total_uah numeric,
  primary key(owner_id,vehicle_id,expense_id),
  foreign key(owner_id,vehicle_id,expense_id) references public.expenses on delete cascade
);
create table public.service_labor (
  owner_id uuid, vehicle_id uuid, expense_id text, ord integer,
  name text not null, amount_uah numeric,
  primary key(owner_id,vehicle_id,expense_id,ord),
  foreign key(owner_id,vehicle_id,expense_id) references public.service_visits on delete cascade
);
create table public.expense_parts (
  owner_id uuid, vehicle_id uuid, expense_id text, ord integer,
  name text not null, quantity numeric, unit text, unit_price_uah numeric, amount_uah numeric,
  primary key(owner_id,vehicle_id,expense_id,ord),
  foreign key(owner_id,vehicle_id,expense_id) references public.expenses on delete cascade
);

do $rls$
declare tbl text;
begin
  foreach tbl in array array['vehicles','categories','payment_sources','tags','expenses','expense_tags',
    'expense_comments','fuel_entries','service_visits','service_labor','expense_parts'] loop
    execute format('alter table public.%I enable row level security',tbl);
    execute format('alter table public.%I force row level security',tbl);
    execute format('revoke all on public.%I from public,anon,authenticated',tbl);
    execute format('grant select on public.%I to authenticated',tbl);
    execute format('create policy own_rows on public.%I for select to authenticated using (owner_id=(select auth.uid()))',tbl);
  end loop;
end $rls$;

-- Internal typed parsers. No client can call the trusted legacy import path.
create function autostat_private.str(j jsonb, lim int, required boolean default true)
returns text language plpgsql set search_path='' as $$
begin
  if not required and j is null then return ''; end if;
  if jsonb_typeof(j) is distinct from 'string' or length(j#>>'{}')>lim
     or (required and j#>>'{}' !~ '[^[:space:]]')
  then raise exception 'Invalid text' using errcode='22023'; end if;
  return j#>>'{}';
end $$;
create function autostat_private.money(j jsonb)
returns numeric language plpgsql set search_path='' as $$
declare x numeric;
begin
  if j is null or j='null' then return null; end if;
  if jsonb_typeof(j)<>'number' then raise exception 'Invalid amount' using errcode='22023'; end if;
  x:=(j#>>'{}')::numeric;
  if x not between 0 and 999999999.99 or x<>round(x,2)
    then raise exception 'Invalid amount' using errcode='22023'; end if;
  return x;
end $$;

create function autostat_private.store_event(
  actor uuid, car uuid, e jsonb, rev int, legacy boolean default false
) returns void language plpgsql set search_path='' as $$
declare
  eid text:=e->>'id';
  kind_ text:=e->>'kind';
  v jsonb:=nullif(e->'visit','null'::jsonb);
  cats text:=nullif(e->>'category','');
  src text:=nullif(e->>'source','');
  day text:=e->>'date';
  exact_day date;
  paid_ numeric:=autostat_private.money(e->'paid');
  status_ text:='Підтверджено';
  odo jsonb:=coalesce(v->'odometer_km',e->'odometer_km');
  station_ text:=e->>'station';
  comments_ jsonb:=coalesce(e->'comments',v->'comments','[]');
  parts_ jsonb:=coalesce(v->'parts',e->'parts','[]');
  tags_ jsonb:=coalesce(e->'tags','[]');
  labor_ jsonb:=coalesce(v->'labor','[]');
  t jsonb;
  k int;
  label text;
  prev public.expenses%rowtype;
begin
  if not legacy then
    if eid is null or length(eid) not between 1 and 100 or rev is null or rev<0 or
       jsonb_typeof(e->'id')<>'string' or kind_ is null or kind_ not in ('expense','fuel','parts','visit','service') or
       e-array['id','kind','version','date','title','category','source','paid','liters','odometer_km',
               'status','tags','comments','note','station','parts','visit'] <> '{}'
    then raise exception 'Invalid event' using errcode='22023'; end if;
    if rev=0 then
      if eid !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        then raise exception 'New ID must be UUIDv4' using errcode='22023'; end if;
    else
      select * into prev from public.expenses
       where owner_id=actor and vehicle_id=car and id=eid for update;
      if prev.version is distinct from rev then raise exception 'Version conflict' using errcode='PT409'; end if;
      status_:=prev.status;
    end if;
    perform autostat_private.str(e->'title',500);
    -- Preserve a legacy missing source or amount on comment edits.
    perform autostat_private.str(e->'source',500,rev=0 or prev.source is not null or src is not null);
    perform autostat_private.str(e->'category',500,status_='Підтверджено');
    perform autostat_private.str(e->'note',10000,false);
    perform autostat_private.str(e->'date',100,false);
    if day is null
       or (coalesce(paid_,0)<=0 and (rev=0 or paid_ is distinct from prev.paid or kind_<>prev.kind))
       or ((kind_='visit')<>(v is not null))
       or (kind_='fuel') is distinct from (coalesce(cats,'')='Пальне')
       or (kind_ in ('visit','service','parts') and cats is distinct from 'СТО')
       or (kind_<>'fuel' and e->>'liters' is not null)
       or (kind_<>'parts' and coalesce(e->'parts','[]')<>'[]')
       or (odo is not null and odo<>'null' and (jsonb_typeof(odo)<>'number' or (odo#>>'{}')::numeric<>trunc((odo#>>'{}')::numeric)))
    then raise exception 'Invalid event type or values' using errcode='22023'; end if;
    if day ~ '^[0-9]{4}-[0-9]{2}$' then perform (day||'-01')::date;
    elsif day !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and day is distinct from prev.partial_date
      then raise exception 'Invalid date' using errcode='22023'; end if;
    if kind_='fuel' then
      perform autostat_private.str(e->'station',500);
      if jsonb_typeof(e->'liters') is distinct from 'number' then raise exception 'Invalid liters' using errcode='22023'; end if;
    elsif kind_='visit' then
      perform autostat_private.str(v->'service',500);
      perform autostat_private.str(v->'description',10000,false);
      if (v->>'expense_id'<>eid) or (v->>'date'<>day)
        or (v->'comments'<>comments_) or (v->'odometer_km'<>e->'odometer_km')
        or (v ? 'total_uah' and autostat_private.money(v->'total_uah') is distinct from paid_)
        or autostat_private.money(v->'labor_total_uah')>paid_
        or autostat_private.money(v->'parts_total_uah')>paid_
        or autostat_private.money(v->'labor_total_uah')+autostat_private.money(v->'parts_total_uah')<>paid_
      then raise exception 'Visit mismatch' using errcode='22023'; end if;
    end if;
  else
    status_:=e->>'status';
    kind_:=coalesce(kind_,case when v is not null then 'visit'
      when cats='Пальне' and e->>'liters' is not null then 'fuel'
      when tags_ ? 'Запчастини' or jsonb_array_length(parts_)>0 then 'parts'
      when cats='СТО' then 'service' else 'expense' end);
    station_:=coalesce(station_,case
      when concat_ws(' ',e->>'title',tags_::text,e->>'note') ~* 'OKKO|ОККО' then 'OKKO'
      when concat_ws(' ',e->>'title',tags_::text,e->>'note') ~* 'UKRNAFTA|УКРНАФТА' then 'UKRNAFTA'
      else '' end);
  end if;
  if jsonb_array_length(comments_)>100 or jsonb_array_length(parts_)>200
     or jsonb_array_length(tags_)>32 or jsonb_array_length(labor_)>200
  then raise exception 'Too many entries' using errcode='22023'; end if;
  if day ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then exact_day:=day::date; end if;
  if cats is not null then insert into public.categories values(actor,cats) on conflict do nothing; end if;
  if src is not null then insert into public.payment_sources values(actor,src) on conflict do nothing; end if;

  if rev=0 then
    insert into public.expenses(owner_id,vehicle_id,id,kind,occurred_on,partial_date,title,paid,category,source,status,note,odometer_km)
    values(actor,car,eid,kind_,exact_day,case when exact_day is null then day end,e->>'title',paid_,cats,src,status_,
           coalesce(e->>'note',''),(odo#>>'{}')::integer)
    on conflict do nothing;
    if not found then raise exception 'Duplicate ID' using errcode='PT409'; end if;
  else
    update public.expenses set version=rev+1,kind=kind_,occurred_on=exact_day,
      partial_date=case when exact_day is null then day end,title=e->>'title',paid=paid_,
      category=cats,source=src,note=coalesce(e->>'note',prev.note),odometer_km=(odo#>>'{}')::integer
    where owner_id=actor and vehicle_id=car and id=eid;
    delete from public.expense_tags where owner_id=actor and vehicle_id=car and expense_id=eid;
    delete from public.expense_comments where owner_id=actor and vehicle_id=car and expense_id=eid;
    delete from public.expense_parts where owner_id=actor and vehicle_id=car and expense_id=eid;
    delete from public.service_visits where owner_id=actor and vehicle_id=car and expense_id=eid;
    delete from public.fuel_entries where owner_id=actor and vehicle_id=car and expense_id=eid;
  end if;
  for t,k in select * from jsonb_array_elements(tags_) with ordinality loop
    label:=autostat_private.str(t,100);
    insert into public.tags values(actor,label) on conflict do nothing;
    insert into public.expense_tags values(actor,car,eid,k,label);
  end loop;
  for t,k in select * from jsonb_array_elements(comments_) with ordinality loop
    insert into public.expense_comments values(actor,car,eid,k,autostat_private.str(t,4000));
  end loop;
  if kind_='fuel' then
    insert into public.fuel_entries values(actor,car,eid,station_,(e->>'liters')::numeric);
  elsif kind_='visit' then
    insert into public.service_visits values(actor,car,eid,v->>'service',coalesce(v->>'description',''),
      autostat_private.money(v->'labor_total_uah'),autostat_private.money(v->'parts_total_uah'));
    for t,k in select * from jsonb_array_elements(labor_) with ordinality loop
      insert into public.service_labor values(actor,car,eid,k,autostat_private.str(t->'name',500),autostat_private.money(t->'amount_uah'));
    end loop;
  end if;
  for t,k in select * from jsonb_array_elements(parts_) with ordinality loop
    if not legacy and (jsonb_typeof(t->'quantity') is distinct from 'number'
       or (t->>'quantity')::numeric not between 0.001 and 999999.999
       or (t->>'quantity')::numeric<>round((t->>'quantity')::numeric,3))
    then raise exception 'Invalid quantity' using errcode='22023'; end if;
    insert into public.expense_parts values(actor,car,eid,k,autostat_private.str(t->'name',500),
      (t->>'quantity')::numeric,autostat_private.str(t->'unit',100,false),
      autostat_private.money(t->'unit_price_uah'),autostat_private.money(t->'amount_uah'));
  end loop;
end $$;
revoke all on all functions in schema autostat_private from public,anon,authenticated;

-- This view is a projection, never a second writable ledger. Every underlying
-- relation enforces the caller's RLS, including the detail records.
create view public.auto_ledgers with (security_invoker=true) as
select v.owner_id,v.vehicle_id,v.vehicle_name,
  jsonb_build_object(
    'drive',case when v.initial_percent is null and v.final_percent is null
      then jsonb_build_array(v.distance_km,v.tank_l)
      else jsonb_build_array(v.distance_km,v.tank_l,v.initial_percent,v.final_percent) end,
    'items',d.items,'services',d.services
  ) as ledger
from public.vehicles v
cross join lateral (
  select
    coalesce(jsonb_agg(jsonb_build_object(
      'id',e.id,'version',e.version,'kind',e.kind,'date',a.day,'title',e.title,'paid',e.paid,
      'category',coalesce(e.category,''),'source',coalesce(e.source,''),'note',e.note,'status',e.status,
      'tags',a.tags,'comments',a.comments,'station',coalesce(f.station,''),'liters',f.liters,
      'odometer_km',e.odometer_km,'parts',case when e.kind='parts' then a.parts else '[]'::jsonb end
    ) order by e.position),'[]') items,
    coalesce(jsonb_agg(jsonb_build_object(
      'expense_id',e.id,'date',a.day,'service',s.service,'description',s.description,
      'odometer_km',e.odometer_km,'labor_total_uah',s.labor_total_uah,
      'parts_total_uah',s.parts_total_uah,'total_uah',e.paid,
      'parts',a.parts,'labor',a.labor,'comments',a.comments
    ) order by e.position) filter(where s.expense_id is not null),'[]') services
  from public.expenses e
  left join public.fuel_entries f on (f.owner_id,f.vehicle_id,f.expense_id)=(e.owner_id,e.vehicle_id,e.id)
  left join public.service_visits s on (s.owner_id,s.vehicle_id,s.expense_id)=(e.owner_id,e.vehicle_id,e.id)
  cross join lateral (
    select coalesce(to_char(e.occurred_on,'YYYY-MM-DD'),e.partial_date) as day,
      coalesce((select jsonb_agg(t.tag order by t.ord) from public.expense_tags t
        where (t.owner_id,t.vehicle_id,t.expense_id)=(e.owner_id,e.vehicle_id,e.id)),'[]') tags,
      coalesce((select jsonb_agg(c.body order by c.ord) from public.expense_comments c
        where (c.owner_id,c.vehicle_id,c.expense_id)=(e.owner_id,e.vehicle_id,e.id)),'[]') comments,
      coalesce((select jsonb_agg(jsonb_build_object('name',p.name,'unit',p.unit,'quantity',p.quantity,
        'unit_price_uah',p.unit_price_uah,'amount_uah',p.amount_uah) order by p.ord) from public.expense_parts p
        where (p.owner_id,p.vehicle_id,p.expense_id)=(e.owner_id,e.vehicle_id,e.id)),'[]') parts,
      coalesce((select jsonb_agg(jsonb_build_object('name',l.name,'amount_uah',l.amount_uah) order by l.ord)
        from public.service_labor l where (l.owner_id,l.vehicle_id,l.expense_id)=(e.owner_id,e.vehicle_id,e.id)),'[]') labor
  ) a
  where (e.owner_id,e.vehicle_id)=(v.owner_id,v.vehicle_id)
) d;
revoke all on public.auto_ledgers from public,anon,authenticated;
grant select on public.auto_ledgers to authenticated;

do $upgrade$
declare
  old autostat_private.auto_ledgers%rowtype;
  e jsonb;
  visit jsonb;
  drive jsonb;
  restored jsonb;
begin
  for old in select * from autostat_private.auto_ledgers loop
    drive:=old.ledger->'drive';
    insert into public.vehicles values(old.owner_id,old.vehicle_id,old.vehicle_name,
      (drive->>0)::numeric,(drive->>1)::numeric,(drive->>2)::numeric,(drive->>3)::numeric);
    for e in select value from jsonb_array_elements(old.ledger->'items') loop
      select x into visit from jsonb_array_elements(old.ledger->'services') x where x->>'expense_id'=e->>'id';
      perform autostat_private.store_event(old.owner_id,old.vehicle_id,
        e || jsonb_build_object('visit',visit),0,true);
    end loop;
    select ledger into strict restored from public.auto_ledgers
      where (owner_id,vehicle_id)=(old.owner_id,old.vehicle_id);
    if not restored @> old.ledger
       or jsonb_array_length(restored->'items')<>jsonb_array_length(old.ledger->'items')
       or jsonb_array_length(restored->'services')<>jsonb_array_length(old.ledger->'services')
    then raise exception 'Ledger roundtrip failed, migration aborted'; end if;
  end loop;
end $upgrade$;

create function public.create_vehicle(p_name text,p_km numeric default null,p_tank numeric default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare car uuid; actor uuid:=auth.uid();
begin
  if actor is null then raise insufficient_privilege; end if;
  if p_name is null or p_name !~ '[^[:space:]]' or length(btrim(p_name))>100
    then raise exception 'Invalid vehicle name' using errcode='22023'; end if;
  insert into public.vehicles(owner_id,vehicle_name,distance_km,tank_l)
    values(actor,btrim(p_name),p_km,p_tank) returning vehicle_id into car;
  return car;
end $$;

create function public.write_event(p_vehicle uuid,p_event jsonb,p_version integer)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid();
begin
  if actor is null or not exists(select from public.vehicles where owner_id=actor and vehicle_id=p_vehicle)
    then raise insufficient_privilege; end if;
  if jsonb_typeof(p_event) is distinct from 'object' or octet_length(p_event::text)>262144
    then raise exception 'Invalid payload' using errcode='22023'; end if;
  perform autostat_private.store_event(actor,p_vehicle,p_event,p_version);
end $$;

create function public.delete_event(p_vehicle uuid,p_id text,p_version integer)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid();
begin
  if actor is null or not exists(select from public.vehicles where owner_id=actor and vehicle_id=p_vehicle)
    then raise insufficient_privilege; end if;
  delete from public.expenses where owner_id=actor and vehicle_id=p_vehicle and id=p_id and version=p_version;
  if not found then raise exception 'Version conflict' using errcode='PT409'; end if;
end $$;

revoke all on function public.create_vehicle(text,numeric,numeric), public.write_event(uuid,jsonb,integer),
  public.delete_event(uuid,text,integer) from public,anon,authenticated;
grant execute on function public.create_vehicle(text,numeric,numeric), public.write_event(uuid,jsonb,integer),
  public.delete_event(uuid,text,integer) to authenticated;
notify pgrst, 'reload schema';
commit;
