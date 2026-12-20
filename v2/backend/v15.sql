-- One short-lived search per paired owner. No access to financial writes.
begin;
set local lock_timeout = '4s';
create table if not exists autostat_private.assistant_requests(
 owner_id uuid primary key references autostat_private.ai_device(owner_id) on delete cascade,
 id uuid not null, message text not null check(length(message) between 1 and 600),
 expires timestamptz not null default now()+interval '3 minutes',
 ticket uuid, result jsonb
);
alter table autostat_private.assistant_requests enable row level security;
revoke all on autostat_private.assistant_requests from public,anon,authenticated;

create or replace function public.assistant_request(j uuid, message_text text default null, discard boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a uuid:=auth.uid(); last_seen timestamptz; data jsonb;
begin
 if a is null or j is null then raise insufficient_privilege; end if;
 select seen into last_seen from autostat_private.ai_device where owner_id=a for update;
 if discard then
   delete from autostat_private.assistant_requests where owner_id=a and id=j;
   return '{}';
 end if;
 if message_text is not null then
   if last_seen is null or last_seen<now()-interval '3 minutes' then return '{"state":"offline"}'; end if;
   delete from autostat_private.assistant_requests where owner_id=a and expires<=now();
   insert into autostat_private.assistant_requests(owner_id,id,message) values(a,j,trim(message_text))
     on conflict do nothing;
 end if;
 select result into data from autostat_private.assistant_requests where owner_id=a and id=j and expires>now();
 if not found then return '{"state":"unavailable"}'; end if;
 if data is null then return '{"state":"waiting"}'; end if;
 delete from autostat_private.assistant_requests where owner_id=a and id=j;
 return jsonb_build_object('state','done','result',data);
end $$;

create or replace function public.assistant_work(token text,j uuid default null,ticket uuid default null,answer jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a uuid; task jsonb;
begin
 update autostat_private.ai_device set seen=now() where secret_hash=encode(sha256(convert_to(token,'UTF8')),'hex')
   and owner_id is not null returning owner_id into a;
 if a is null then raise insufficient_privilege; end if;
 delete from autostat_private.assistant_requests where owner_id=a and expires<=now();
 if j is not null then
   if jsonb_typeof(answer) is distinct from 'object' or octet_length(answer::text)>4096 then raise exception 'Invalid result'; end if;
   update autostat_private.assistant_requests r set result=answer,message='-',ticket=null
     where owner_id=a and id=j and r.ticket=assistant_work.ticket and result is null;
   return '{}';
 end if;
 update autostat_private.assistant_requests r set ticket=gen_random_uuid()
   where owner_id=a and r.ticket is null and result is null
   returning jsonb_build_object('mode','chat','id',r.id,'ticket',r.ticket,'text',message) into task;
 if task is not null then return task; end if;
 return public.ai_work(token);
end $$;
revoke all on function public.assistant_request(uuid,text,boolean),public.assistant_work(text,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.assistant_request(uuid,text,boolean) to authenticated;
grant execute on function public.assistant_work(text,uuid,uuid,jsonb) to anon;
notify pgrst,'reload schema';
commit;
select has_function_privilege('authenticated','public.assistant_request(uuid,text,boolean)','execute') as chat_enabled,
 not has_function_privilege('anon','public.assistant_request(uuid,text,boolean)','execute') as restricted;
