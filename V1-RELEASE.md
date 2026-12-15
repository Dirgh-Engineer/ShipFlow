# V1 private release gates

Follow [the password-only release plan](PASSWORD-ROLLOUT.md) and [permission matrix](ADMIN-GUIDE.md). The private repository is Dirgh-Engineer/ShipFlow. Pushing main triggers deployment, so obtain deployment approval first. Keep the existing production hostname and restrict the shop allowlist to the test store. The maximum remembered session length is 30 days from password login, subject to earlier revocation or provider expiry.

## Database change window

1. Keep traffic closed and stop exports. Verify project ID, Owner UID, existing 001 objects and privileges, Auth session columns and existing function definitions. Run preflight A in [Supabase operations](SUPABASE-OPERATIONS.md). Record the original grants and definitions privately. Check for schema drift before replaying any file. Never rerun 001. Require approval and a fresh manual encrypted backup with a successful isolated restoration per [recovery](BACKUP-RECOVERY.md). Daily scheduling is deferred. A failed password connection is not a backup.
2. Apply only outstanding approved files in order from 003 through 006. Verify each transaction. Replaying 003 can shorten the session window.
3. Require eight PASS results in supabase/verify_security.sql and deny direct client access to memberships. Check the active session, rate-limit and webhook functions and service role permissions.
4. Defer 002_retention.sql and schedule_retention.sql. Retention is independent of the access upgrade. Keep Cron off and SHIPFLOW_RETENTION_ENABLED false. Require separate approval, legal hold review, verified recovery and duplicate prevention checks before enabling cleanup.
5. On error roll back the open transaction. For committed changes close Access, suspend exports and revert application and database together. For 005 restore the previous active_session definition and grants from 003 and require login again. For 004 preserve receipts and reconcile outstanding deliveries before restoring previous RPCs. For 003 keep restrictive grants and restore reviewed prior functions only with compatible code. Never reopen direct client access. Stop both cleanup paths if 002 was enabled. Deleted data requires isolated recovery and reconciliation with erasure obligations and subsequent shipments. Never blindly restore over live data.

## Acceptance

Use synthetic orders and the authorized test store only. Verify the live login, invitation, recovery, role and revocation paths, audit history, exports and duplicate checks. Record measured CPU, request volume, memory and subrequests on the actual Worker. Local runs cannot establish hosted acceptance.
