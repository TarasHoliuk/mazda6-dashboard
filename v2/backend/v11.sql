-- Deploy the Drive-only worker before running this migration.
begin;
do $$
declare
  cleanup constant text := 'delete from autostat_private.link_requests where expires < now();';
  job cron.job%rowtype;
begin
  lock table autostat_private.chat_links in access exclusive mode;
  if exists (select from autostat_private.chat_links) then
    raise exception 'Existing linked identities require review';
  end if;
  select * into strict job from cron.job where jobname = 'vidmitka-export';
  if position(cleanup in job.command) = 0 or position('due_exports' in job.command) = 0 then
    raise exception 'Unexpected export command';
  end if;
  perform cron.alter_job(job.jobid, command := replace(job.command, cleanup, ''));
end $$;
drop table autostat_private.link_requests, autostat_private.chat_links;
commit;
