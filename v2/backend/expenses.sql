-- Apply as the table owner after schema.sql. No ledger data is changed on install.
begin;
create or replace function public.save_expense(
  p_vehicle uuid, p_id text, p_changes jsonb, p_expected jsonb default null
) returns jsonb
language plpgsql volatile security definer set search_path = ''
as $fn$
declare
  actor uuid := auth.uid();
  doc jsonb;
  prior jsonb;
  candidate jsonb;
  pos integer;
  field text;
  day text;
  amount numeric;
  volume numeric;
begin
  if actor is null then raise insufficient_privilege; end if;
  if p_id is null or length(p_id) not between 1 and 100
     or jsonb_typeof(p_changes) is distinct from 'object' or p_changes = '{}'
     or octet_length(p_changes::text)>16384
     or p_changes - array['date','category','title','paid','liters','status','source','tags','note'] <> '{}'
  then raise exception 'Invalid expense fields' using errcode='22023'; end if;

  -- Explicit ownership is required even when the function owner bypasses RLS.
  select ledger into doc from public.auto_ledgers
    where owner_id=actor and vehicle_id=p_vehicle for update;
  if not found then raise insufficient_privilege; end if;
  if jsonb_typeof(doc->'items') is distinct from 'array'
     or jsonb_typeof(doc->'services') is distinct from 'array'
  then raise exception 'Invalid ledger' using errcode='PT409'; end if;
  select item, n-1 into prior,pos from jsonb_array_elements(doc->'items')
    with ordinality t(item,n) where item->>'id'=p_id;
  if p_expected is null then
    -- Client keeps the same UUID across retries, including network timeouts.
    if p_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    then raise exception 'New expenses require UUIDv4' using errcode='22023'; end if;
    candidate := jsonb_build_object('id',p_id,'tags','[]'::jsonb,'note','','source','',
      'liters',null,'status','На звірку') || p_changes;
    if prior=candidate then return prior; end if;
    if prior is not null then raise exception 'ID conflict' using errcode='PT409'; end if;
  else
    if prior is null or (select count(*) from jsonb_array_elements(doc->'items') x where x->>'id'=p_id)<>1
    then raise exception 'Expense unavailable' using errcode='PT409'; end if;
    candidate := p_expected || p_changes;
    if prior=candidate then return prior; end if;
    if prior<>p_expected then raise exception 'Refresh the expense' using errcode='PT409'; end if;
    if exists(select from jsonb_array_elements(doc->'services') v where v->>'expense_id'=p_id)
       and p_changes - array['source','note','tags'] <> '{}'
    then raise exception 'Linked service is protected' using errcode='PT409'; end if;
  end if;

  foreach field in array array['date','category','title','status','source','note'] loop
    if jsonb_typeof(candidate->field) is distinct from 'string'
       or length(candidate->>field)>(case when field='note' then 2000 when field='title' then 500 else 100 end)
    then raise exception 'Invalid text' using errcode='22023'; end if;
  end loop;
  if candidate->>'title' !~ '[^[:space:]]' or candidate->>'status' not in ('Підтверджено','На звірку')
     or (candidate->>'status'='Підтверджено' and candidate->>'category' !~ '[^[:space:]]')
     or jsonb_typeof(candidate->'tags') is distinct from 'array'
  then raise exception 'Invalid metadata' using errcode='22023'; end if;
  if jsonb_array_length(candidate->'tags')>20 or exists(
    select from jsonb_array_elements(candidate->'tags') tag
    where jsonb_typeof(tag)<>'string' or length(tag#>>'{}')>64 or tag#>>'{}' !~ '[^[:space:]]')
    or (select count(distinct tag) from jsonb_array_elements(candidate->'tags') tag)<>jsonb_array_length(candidate->'tags')
  then raise exception 'Invalid tags' using errcode='22023'; end if;
  if prior is null or p_changes ? 'date' then
    day := candidate->>'date';
    if day !~ '^[0-9]{4}-[0-9]{2}(-[0-9]{2})?$'
    then raise exception 'Invalid date' using errcode='22023'; end if;
    perform (case when length(day)=7 then day||'-01' else day end)::date;
  end if;
  if jsonb_typeof(candidate->'paid') is distinct from 'number'
  then raise exception 'Amount required' using errcode='22023'; end if;
  amount := (candidate->>'paid')::numeric;
  if amount<=0 or amount>999999999.99 or amount<>round(amount,2)
  then raise exception 'Invalid UAH amount' using errcode='22023'; end if;
  if candidate->>'category'='Пальне' then
    if jsonb_typeof(candidate->'liters') is distinct from 'number'
    then raise exception 'Liters required' using errcode='22023'; end if;
    volume := (candidate->>'liters')::numeric;
    if volume<=0 or volume>10000 or volume<>round(volume,3)
    then raise exception 'Invalid liters' using errcode='22023'; end if;
  elsif candidate->>'liters' is not null then
    raise exception 'Unexpected liters' using errcode='22023';
  end if;
  if prior is null then
    doc := jsonb_set(doc,'{items}',(doc->'items') || jsonb_build_array(candidate));
  else
    doc := jsonb_set(doc,array['items',pos::text],candidate,false);
  end if;
  update public.auto_ledgers set ledger=doc where owner_id=actor and vehicle_id=p_vehicle;
  if not found then raise insufficient_privilege; end if;
  return candidate;
end
$fn$;
revoke all on function public.save_expense(uuid,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.save_expense(uuid,text,jsonb,jsonb) to authenticated;
notify pgrst, 'reload schema';
commit;
