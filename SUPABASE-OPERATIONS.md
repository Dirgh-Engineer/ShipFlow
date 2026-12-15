> **Password-only release:** Follow [the current rollout plan](PASSWORD-ROLLOUT.md). Earlier Access, MFA, invitation, deployment and SQL directions below describe the previous release.

# ShipFlow database change record · owner approval required

## Before running SQL

**Free plan gate** — Complete [ShipFlow backup and recovery](BACKUP-RECOVERY.md) first. Verify a real hosted archive with RestoreTest and record the results. No hosted backup or daily task has been verified by the synthetic drill.

## Current upgrade order

The existing workspace already has 001. Never rerun it. After verified backup and owner approval run preflight A. Open separate SQL Editor queries as postgres and run each entire file with no selection, first [003](supabase/migrations/003_staff_security.sql) for session and rate checks, then [004](supabase/migrations/004_webhook_receipts.sql) for webhook receipts and exact-store audit redaction. The latter RPC is also required for processing shop/redact in development. It replaces only matching store tokens and preserves other stores in a combined event. Both are independent of 002. Run [security verification](supabase/verify_security.sql) and validate an existing Owner session, revoked session and duplicate signed test delivery before allowing traffic. Follow [admin setup](ADMIN-GUIDE.md). Never grant a client access to these private functions to fix a failure.

After 003 and 004, the 30-day release also needs [005_session_lifetime.sql](supabase/migrations/005_session_lifetime.sql). Apply only after separate approval and verified recovery. Review the entire transaction and run it as postgres in the intended staging project. This replaces only the private session check and preserves bans, expiry, confirmation, revocation and service-only execution. Do not rerun 003 afterward because it reinstates the old limit. Keep Supabase JWTs short-lived. Inspect any separate Auth timebox, inactivity and single-session settings and the Access policy. Any earlier limit can still terminate access. Test with synthetic identities, including revoked sessions, before promotion. Previously issued ShipFlow seals require a new login and MFA once. This does not revoke Shopify grants. For rollback restore the former private function from 003 with its original grants alongside the compatible prior application version and require sign-in again.

Steps B through D below are deferred. Require separate retention approval, verified recovery and clearance of legal holds. The reviewed version is v3. It also expires review details after 30 days. SHIPFLOW_RETENTION_ENABLED=true activates application cleanup independently of Cron. Leave it false until approved. To pause both paths also turn this flag off and restart all instances.

The previous hosted development check used two disposable identities, tested API restrictions on eight tables and verified that workspace access converted an expired fictional batch into a scoped SHA-256 fingerprint. Both workspaces were removed. Local PostgreSQL tests exercise the migration. Neither check proves that hosted Cron runs or that a backup exists. Do not use production data for rehearsal.

1. In the Supabase Dashboard select the development project associated with this installation. Open **Database → Backups**. Record the plan, newest successful recovery point, retention window, restore permissions, region and whether PITR is enabled. Stop before cleanup if there is no recoverable backup. Test a restore in a restricted isolated project and record recovery time and data loss window. Reconcile erased records, post-backup shipments, tokens and permissions before reopening access. Keep outbound integrations disabled during recovery.
2. [Supabase backups](https://supabase.com/docs/guides/platform/backups) describes daily database backups on Pro (7 days), Team (14) and Enterprise (up to 30). On Free, arrange regular logical dumps using the documented CLI procedure to restricted encrypted offsite storage. Verify complete coverage including Auth and policies. Storage object contents require separate protection. Check PITR separately. [Supabase's DPA](https://supabase.com/legal/customer-resources/data-processing-addendum) describes AES-256 for scheduled backups. Obtain evidence for your actual plan, replicas, PITR, retention, deletion and restored copies. Require encrypted transport, encrypted storage, separate key custody, restricted recovery access and recovery drills. Keep TOKEN_KEY recoverable separately from the database. Local downloads need independent protection.
3. Approve retention and coordinate a maintenance window. Pause older app versions and any old cleanup job before upgrading. Never rerun 001. Reconcile previously purged batches with carrier records before exporting. Run each block separately in **SQL Editor → New query** as postgres. Use **Run** with no partial selection.

### A · Preflight

```sql
select current_user, current_setting('server_version'), current_setting('TimeZone'),
  encode(sha256(convert_to('test','UTF8')),'hex') is not null as hashing,
  (select installed_version from pg_available_extensions where name='pg_cron') as cron;
select c.relname,c.relrowsecurity from pg_class c
where c.relnamespace='public'::regnamespace and c.relname in
('organizations','audit_logs','limits','export_batches','exported_orders','connected_stores','memberships','privacy_requests');
select count(*) as invalid_snapshots from public.organizations
where jsonb_typeof(state->'history') is distinct from 'array'
or jsonb_typeof(state->'audit') is distinct from 'array'
or (state ? 'retired' and jsonb_typeof(state->'retired') is distinct from 'object');
```

Require postgres, hashing true, eight RLS-enabled rows and zero invalid snapshots. Cron can be absent until step D. Stop and investigate discrepancies.

### B · Install

Paste the entire reviewed [002_retention.sql](supabase/migrations/002_retention.sql) including BEGIN and COMMIT. Run once. This replaces the invoker function and restricts execution. It does not run cleanup. Check that all three results below are false.

```sql
select r,has_function_privilege(r,'public.expire_shipflow_records()','execute')
from unnest(array['anon','authenticated','service_role']) r;
```

### C · Rehearse without committing

Run the whole block together in staging. It temporarily executes real deletes inside a transaction. Review any external triggers first. Expect zero missing markers. If no old orders exist, zero candidates provides no evidence of conversion. Use the local synthetic migration test for that case. On error run ROLLBACK before continuing and investigate.

```sql
begin;
create temp table expected on commit drop as
select t.id,b->>'shop' as shop, encode(sha256(convert_to(
 t.id::text || '|' || (b->>'shop') || '|' || (o->>'id'),'UTF8')),'hex') as fingerprint
from public.organizations t cross join lateral jsonb_array_elements(state->'history') b
cross join lateral jsonb_array_elements(b->'orders') o
where (b->>'time')::timestamptz < now()-interval '90 days';
select public.expire_shipflow_records();
select count(*) candidates, count(*) filter(where
 ((t.state->'retired'->e.shop) ? e.fingerprint) is not true) missing
from expected e left join public.organizations t on t.id=e.id;
rollback;
```

### D · Schedule after approval

Enable [Supabase Cron](https://supabase.com/docs/guides/cron) in Integrations → Cron (pg_cron). Inspect existing jobs for duplicate schedules. Paste and run the entire [schedule_retention.sql](supabase/schedule_retention.sql) as postgres. It checks the function version and extension and schedules shipflow-daily-retention at 03:17 in the scheduler timezone. Check the returned active flag. Run the following now and again after the first scheduled run.

```sql
select current_setting('cron.timezone',true), j.active,j.schedule,r.status,r.start_time,r.end_time
from cron.job j left join cron.job_run_details r on j.jobid=r.jobid
where j.jobname='shipflow-daily-retention' order by r.start_time desc limit 5;
```

Require active and a recent succeeded result. Alert daily on missing runs, failures and overdue rows. Concurrently changed snapshots are retried on later runs. Verify deletion from relational projections too. To pause scheduling run `select cron.unschedule('shipflow-daily-retention');`. This does not undo deletes or stop app cleanup on access.

History expires after 90 days, audit after 180 days and limit rows one day after expiry. Fingerprints survive history expiry per workspace and shop until redaction or workspace deletion. They block ordinary export and cannot reconstruct an expired batch. They cannot detect shipments outside ShipFlow. Monitor snapshot size and migrate fingerprints to a separate protected table before reaching the size limit. Track and purge completed privacy requests separately. Review necessity of fingerprints at offboarding and periodically.

## Password enforcement

In **Authentication → Sign In / Providers → Email** open password security settings. Set minimum length to 15 and required characters to lowercase, uppercase, digits and symbols. Enable leaked-password protection where available (Pro and above). Save and test rejection of public signup, weak and strong synthetic invitation activations, recovery and password changes. Review secure password change settings and test reauthentication with older sessions before rollout. Record evidence without credentials. Existing passwords need a separate reset and session revocation plan. Require MFA and least privilege for operators across Supabase, Shopify, email, hosting and source control. App validation alone cannot enforce provider policy. See [password security](https://supabase.com/docs/guides/auth/password-security).
## Testing persistent sessions locally

After npm run build, run `node scripts/test-sessions.mjs` using a Windows account that supports Edge profile encryption. It starts an isolated Next production server on loopback port 3198 with a disposable local identity service and temporary Edge profile. It checks the default checkbox state, MFA, persistent and session-only cookies, browser restart, automatic token rotation on homepage resume, logout and denial of a revoked identity. It does not exercise the hosted Supabase or Cloudflare accounts. The unit tests use a simulated clock for the 30-day boundary and PostgreSQL simulation for the session RPC. A real machine reboot and 30 days of elapsed time are outside this drill.
