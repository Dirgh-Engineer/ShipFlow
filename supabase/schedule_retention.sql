-- Optional. Enable Supabase Cron first and review 002 and retention periods.
-- Run as postgres only after approval. A named job can be scheduled again safely.
begin;
do $$
begin
  if obj_description('public.expire_shipflow_records()'::regprocedure,'pg_proc')
     is distinct from 'ShipFlow retention v3 with scoped duplicate fingerprints and review expiry'
    then raise exception 'Apply reviewed 002_retention.sql first'; end if;
  if not exists(select 1 from pg_extension where extname='pg_cron')
    then raise exception 'Enable Supabase Cron first'; end if;
end $$;
select cron.schedule('shipflow-daily-retention','17 3 * * *',
  'select public.expire_shipflow_records()');
commit;
-- Verify active and then verify success after the first scheduled run.
select j.jobname,j.active,j.schedule,r.status,r.end_time
from cron.job j left join lateral
  (select status,end_time from cron.job_run_details d
   where d.jobid=j.jobid order by start_time desc limit 1) r on true
where j.jobname='shipflow-daily-retention';
