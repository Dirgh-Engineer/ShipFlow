-- Read-only catalog check in the ShipFlow project's Supabase SQL Editor.
-- Does not query merchant data. Expect eight PASS rows.
with expected (name) as (
  values ('organizations'),('memberships'),('connected_stores'),('export_batches'),
         ('exported_orders'),('audit_logs'),('privacy_requests'),('limits')
), flags as (
  select e.name,c.relrowsecurity as rls,
    has_any_column_privilege('anon',c.oid,'select,insert,update,references')
      or has_table_privilege('anon',c.oid,'delete,truncate,trigger') as anonymous_grant,
    has_any_column_privilege('authenticated',c.oid,'select') as authenticated_read,
    has_any_column_privilege('authenticated',c.oid,'insert,update,references')
      or has_table_privilege('authenticated',c.oid,'delete,truncate,trigger') as authenticated_write,
    (select count(*) from pg_policies p where p.schemaname='public' and p.tablename=e.name) as policies,
    (select count(*) from pg_policies p where p.schemaname='public' and p.tablename=e.name
      and p.policyname='shipflow_membership_mfa' and p.permissive='RESTRICTIVE'
      and p.cmd='SELECT' and p.roles=array['authenticated']::name[]
      and p.qual like '%auth.jwt()%' and p.qual like '%aal2%') as mfa_read,
    to_regprocedure('public.shipflow_session(uuid,uuid)') is not null as staff_installed,
    (select count(*) from pg_policies p where p.schemaname='public' and p.tablename=e.name
      and p.policyname='own_membership' and p.cmd='SELECT'
      and p.roles=array['authenticated']::name[] and p.qual like '%user_id%auth.uid()%') as own_read
  from expected e left join pg_class c on c.relname=e.name and c.relnamespace='public'::regnamespace and c.relkind='r'
)
select name,case when rls and not anonymous_grant and not authenticated_write
  and (case when name='memberships' then own_read=1 and policies=1+mfa_read
    and ((authenticated_read and mfa_read=case when staff_installed then 1 else 0 end)
      or (not authenticated_read and staff_installed and mfa_read=0
        and has_table_privilege('service_role','public.memberships','select')))
    else not authenticated_read and policies=0 end)
  then 'PASS' else 'REVIEW' end as result,rls,anonymous_grant,authenticated_read,authenticated_write,policies
from flags order by name;
