begin;
create table if not exists public.auto_ledgers (
 owner_id uuid not null references auth.users(id) on delete cascade,
 vehicle_id uuid not null,
 vehicle_name text not null,
 ledger jsonb not null check (jsonb_typeof(ledger)='object'),
 primary key(owner_id,vehicle_id)
);
alter table public.auto_ledgers enable row level security;
alter table public.auto_ledgers force row level security;
revoke all on public.auto_ledgers from public, anon, authenticated;
grant select on public.auto_ledgers to authenticated;
drop policy if exists read_own_vehicle on public.auto_ledgers;
create policy read_own_vehicle on public.auto_ledgers for select to authenticated
using (owner_id=(select auth.uid()));
commit;
