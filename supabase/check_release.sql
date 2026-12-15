-- Run in the project SQL editor. Returns booleans only, even on a partial migration.
begin read only;
with routines as (
  select to_regprocedure('shipflow_private.active_session(uuid,uuid)') as active,
         to_regprocedure('public.shipflow_session(uuid,uuid)') as session_rpc,
         to_regprocedure('public.shipflow_burst(text)') as burst,
         to_regprocedure('public.shipflow_webhook(text,integer,text)') as webhook,
         to_regprocedure('public.shipflow_redact_audit(text)') as redact,
         to_regprocedure('shipflow_private.redact_audit_shop(text)') as redact_private
)
select active is not null as m003_active,
       session_rpc is not null as m003_session,
       burst is not null as m003_burst,
       exists (select from pg_policies where schemaname='public'
         and tablename='memberships' and policyname='shipflow_membership_mfa'
         and permissive='RESTRICTIVE') as m003_mfa_policy,
       webhook is not null as m004_webhook,
       redact is not null as m004_redact,
       redact_private is not null as m004_private,
       coalesce(pg_get_functiondef(active) like '%720 hours%'
         and pg_get_functiondef(active) like '%s.created_at <= now()%',false) as m005_age_checks,
       exists (select from public.privacy_requests where payload is not null) as privacy_payloads
from routines;
rollback;
