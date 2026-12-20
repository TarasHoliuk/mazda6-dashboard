-- Manage attachments independently from financial edits. A missing revision means read.
begin;
set local lock_timeout='4s';
create or replace function public.manage_photos(
  car uuid, item text, expected text default null,
  keep_pages integer[] default null, additions jsonb default '[]'::jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid();
  original jsonb;
  updated jsonb;
  revision text;
  used_bytes bigint;
begin
  if actor is null then raise insufficient_privilege; end if;
  if expected is not null then
    -- Serialize quota changes for this owner, then take the same expense lock as ai_tasks.
    perform pg_advisory_xact_lock(hashtextextended(actor::text, 14));
    perform 1 from autostat_private.ai_device where owner_id=actor for update;
    perform 1 from public.expenses e join public.vehicles v using(owner_id,vehicle_id)
      where e.owner_id=actor and e.vehicle_id=car and e.id=item and v.active for update of e;
    if not found then raise insufficient_privilege; end if;
  end if;
  select coalesce((select images from autostat_private.event_files
    where owner_id=actor and vehicle=car and expense_id=item),'[]'::jsonb) into original;
  revision:=encode(sha256(convert_to(original::text,'UTF8')),'hex');
  if expected is null then
    return jsonb_build_object('images',original,'revision',revision);
  end if;
  if revision<>expected then raise exception 'Photos changed' using errcode='PT409'; end if;
  if keep_pages is null or jsonb_typeof(additions) is distinct from 'array'
    or jsonb_array_length(additions)>8 or octet_length(additions::text)>6900000
    or cardinality(keep_pages)<>(select count(distinct i) from unnest(keep_pages) i
       where i>=0 and i<jsonb_array_length(original))
    or exists(select from jsonb_array_elements_text(additions) a(img)
       where img is null or length(img) not between 32 and 860000
       or left(img,4)<>'/9j/' or img ~ '[^a-zA-Z0-9+/=]' or substring(decode(img,'base64') from octet_length(decode(img,'base64'))-1)<>decode('ffd9','hex'))
  then raise exception 'Invalid photos' using errcode='22023'; end if;
  select coalesce(jsonb_agg(photo order by ord),'[]'::jsonb) into updated
    from jsonb_array_elements(original) with ordinality x(photo,ord)
    where (ord-1)=any(keep_pages);
  if jsonb_array_length(additions)>0 then
    select updated || coalesce(jsonb_agg(to_jsonb(img) order by n),'[]'::jsonb) into updated
    from (select img,min(ord) n from jsonb_array_elements_text(additions) with ordinality x(img,ord)
      where not updated @> jsonb_build_array(img) group by img) d;
    if jsonb_array_length(updated)>greatest(8,jsonb_array_length(original)) then
      raise exception 'Too many photos' using errcode='22023';
    end if;
    select coalesce(sum(pg_column_size(images)),0) into used_bytes
      from autostat_private.event_files where owner_id=actor and (vehicle,expense_id)<>(car,item);
    if used_bytes+pg_column_size(updated)>60000000 and pg_column_size(updated)>pg_column_size(original)
      then raise exception 'Photo quota' using errcode='PT413'; end if;
  end if;
  if updated='[]'::jsonb then
    delete from autostat_private.event_files where owner_id=actor and vehicle=car and expense_id=item;
  else
    insert into autostat_private.event_files(owner_id,vehicle,expense_id,images)
      values(actor,car,item,updated) on conflict(owner_id,vehicle,expense_id)
      do update set images=excluded.images;
  end if;
  return jsonb_build_object('count',jsonb_array_length(updated));
end $$;
revoke all on function public.manage_photos(uuid,text,text,integer[],jsonb) from public,anon;
grant execute on function public.manage_photos(uuid,text,text,integer[],jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
select has_function_privilege('authenticated','public.manage_photos(uuid,text,text,integer[],jsonb)','execute') as owner_access,
 not has_function_privilege('anon','public.manage_photos(uuid,text,text,integer[],jsonb)','execute') as anon_blocked;
