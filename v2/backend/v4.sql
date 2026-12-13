begin;
set local lock_timeout='5s';
lock table public.expenses in share row exclusive mode;
with changed as (
  update public.expenses set kind='visit', version=version+1 where kind='service'
  returning owner_id, vehicle_id, id
)
insert into public.service_visits(owner_id,vehicle_id,expense_id,service,description)
select owner_id,vehicle_id,id,'','' from changed;
alter table public.expenses add constraint current_expense_kind
  check (kind in ('expense','parts','fuel','visit'));
notify pgrst, 'reload schema';
commit;
