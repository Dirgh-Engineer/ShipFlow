# ShipFlow · independent Windows backup and recovery

**Release gate** — Do not run 002 or schedule retention until an actual development archive has passed RestoreTest and the owner has checked recovery evidence. The synthetic test alone cannot establish recoverability. Backup rotation is independent of database retention. No paid Supabase subscription required.

## Last development drill

The local synthetic PostgreSQL restore test passed, including authentication records and tamper checks. The hosted session pooler on port 5432 rejected password authentication before pg_dump. The protected local configuration exists but there was no verified hosted archive or restore marker. Check the exact project, session pooler username and raw database password locally with UpdatePassword. Do not paste a URI, API secret or password into chat or a command. Do not reset a shared password without coordinating dependents. Keep retention and scheduling off until RestoreTest succeeds on a real archive. Windows availability affects backup freshness even when the application runs in the cloud.

## Scope and custody

The portable [PostgreSQL tools](https://www.enterprisedb.com/download-postgresql-binaries) make one consistent [custom-format dump](https://www.postgresql.org/docs/18/app-pgdump.html) of public, shipflow_private and auth. This includes schema definitions, functions, triggers, grants, policies, all eight application tables, Supabase users, identities, password hashes and session data where accessible. It also includes encrypted Shopify tokens and personal information. Treat every archive as highly sensitive.

A schema-filtered dump omits external dependencies. It does not recreate global roles, project configuration, platform extensions outside those schemas, Storage objects, Edge Functions, Cron schedules or external credentials. Record versions, grants, extensions and Auth settings separately. Keep ShipFlow TOKEN_KEY and required historical keys in an independent protected recovery vault. Without these keys restored ciphertext may be unusable. Revoke restored sessions and reconcile revoked tokens before any service resumes.

Backup and UpdatePassword contact Supabase. It invokes pg_dump with a read-only transaction setting over TLS verify-full. A database password is separate from Supabase API keys. The launcher uses Windows current-user DPAPI for saved configuration, a private NTFS folder and masked console input. It sends settings through a local pipe. Only the psql version check and pg_dump receive the hosted password as PGPASSWORD. Other processes with sufficient Windows privileges may access memory or environment data. Use a trusted dedicated account, encrypted drives including system paging, restricted code directories and a locked workstation. Do not record terminal sessions, enable diagnostic dumps or use an untrusted script checkout.

No plaintext dump is saved. The archive uses AES-256-GCM, a fresh 16-byte salt and 12-byte nonce, scrypt N=131072, r=8, p=1 and a 16-byte authentication tag. Decryption and validation happen in memory. Allow several GB of RAM. Dumps over 768 MiB or a tool step over 10 minutes fail. A partial file is encrypted. Investigate failures promptly.

## Correcting a rejected database password

Run `.\backup\ShipFlow.exe UpdatePassword` from the project folder. Enter the current PostgreSQL password locally without URL encoding or surrounding quotes. This runs a normal encrypted backup including rotation. Only after success does the launcher replace the current-user DPAPI file, preserving the independent archive passphrase. It does not change the remote password.

## One-time local configuration

1. Confirm the destination is a dedicated **encrypted** NTFS volume available to your normal Windows login. D:\ShipFlowBackups is the default outside the Git tree rooted at C:\. A second drive letter may be on the same physical device. Use an independent offline or off-site copy as well. Keep the backup passphrase and application keys separately in a password manager with recovery access. Never put them in chat, source files or command arguments.
2. In Supabase **Connect** choose [Session pooler or Direct](https://supabase.com/docs/guides/database/connecting-to-postgres) on port 5432. Use the PostgreSQL database password and the project reference. For pooler use the hostname alone from the dashboard. The user is derived as postgres.projectref or postgres for direct connections. Do not use transaction mode, a connection URI or the API key. Confirm server major version is at most 18. For the direct host download the trusted CA from the project's database SSL settings. For the shared pooler, system selects the bundled Supabase Root 2021 CA (expires 26 April 2031). An explicit CA path takes precedence. If verification fails obtain the correct CA or change to a verified direct endpoint. Never disable verification.
3. Open a normal Windows PowerShell terminal in the ShipFlow project directory. Run the following one command at a time. Enter the masked values locally. Use a distinct randomly generated passphrase of at least 32 characters and retain it independently. The same Windows login is required to read local.dpapi. The passphrase alone can decrypt an archive on a recovery machine.

```powershell
.\backup\ShipFlow.exe Setup
.\backup\ShipFlow.exe Backup
.\backup\ShipFlow.exe RestoreTest
```

Setup creates the directory itself. Do not pre-create a directory with inherited permissions. For an alternate destination append a dedicated drive-root folder such as E:\ShipFlowBackups to every command. Keep one project per directory. If changing credentials, stop the scheduled task, move local.dpapi to protected temporary custody, repeat Setup with the same passphrase, test again and retire the old configuration securely. Never lose keys for unexpired archives.

4. Require PASS for encrypted archive, rotation and isolated restore. Record archive timestamp, size, SHA-256, tester, duration and result in a restricted register. Verify that the right project was selected. No data rows should appear in logs. A restore decrypts the archive with the independently entered passphrase, provisions a fresh loopback-only SCRAM PostgreSQL cluster on a random port, establishes local stand-in roles and checks the schema, eight RLS flags and organization-to-user integrity. RestoreTest stops and removes the temporary database. Local database files contain plaintext during the test. Use an encrypted volume. Check for abandoned sf-drill-* folders after crashes and confirm no process uses them before authorized disposal. A restore failure, including a missing hosted dependency or privilege, blocks migration approval. Do not suppress errors.

## Daily operation

After a successful restore, register the task once.

```powershell
.\backup\ShipFlow.exe Schedule
Get-ScheduledTask -TaskName 'ShipFlow Daily Backup'
Get-ScheduledTaskInfo -TaskName 'ShipFlow Daily Backup'
Get-ChildItem D:\ShipFlowBackups -Filter '*.sfpg' | Sort-Object LastWriteTime -Descending | Select-Object Name,Length,LastWriteTime
```

Default time is 02:00 local. For a different time register with e.g. `.\backup\ShipFlow.exe Schedule D:\ShipFlowBackups 06:30`. This limited interactive task requires the same user signed in, computer available and drive mounted. A locked session is fine. Start-when-available is enabled. A logged-out or offline PC cannot guarantee daily backups. Keep the workstation available or run Backup manually after any miss. Do not register twice. Check LastTaskResult is zero and newest file is under 26 hours old every day. Treat a missing run as a recovery incident. Run RestoreTest monthly and after schema or tool changes. Verify access to the independent key copy.

On successful archive write the script decrypts the saved bytes, compares them with the original dump and validates the archive catalog before final rename. Only matching shipflow-<13 digit UTC epoch milliseconds>.sfpg files aged at least 168 hours are removed from that directory. Failed backups skip normal expiry. Review overdue files, encrypted partials and external copies after failures. Apply the same seven-day expiry to secondary copies and record exceptions. Keep an independently secured copy away from the workstation. Never copy local.dpapi with archives.

## Disaster recovery

1. Stop shipping and scheduling, isolate the incident and choose a trusted pre-incident archive. Verify its recorded digest. Restore only trusted dumps because database objects can execute code. Use a disconnected clean Windows recovery host with encrypted NTFS, the tools below and a dedicated directory with inheritance disabled and only your recovery identity as owner and grantee. Copy only the encrypted archive there. RestoreTest and RecoverLocal do not need the original DPAPI file or a hosted connection.
2. Substitute an actual archive filename. First rehearse. To retain a **stopped local recovery cluster** for a database operator, explicitly select RecoverLocal and enter a new unique local password plus the archive passphrase.

```powershell
.\backup\ShipFlow.exe RestoreTest D:\ShipFlowBackups shipflow-1234567890123.sfpg
.\backup\ShipFlow.exe RecoverLocal D:\ShipFlowBackups shipflow-1234567890123.sfpg
```

3. RecoverLocal prints the newly created local database directory. Keep it restricted. Only on the isolated host, using the printed path, start PostgreSQL and inspect with a masked password prompt.

```powershell
$cluster = Read-Host 'Recovered local db directory'
.\backup\tools\pgsql\bin\pg_ctl.exe start -D $cluster -l "$cluster\recovery.log" -o "-h 127.0.0.1 -p 55439" -w
.\backup\tools\pgsql\bin\psql.exe -X -h 127.0.0.1 -p 55439 -U postgres -d postgres -W -f .\supabase\verify_security.sql
.\backup\tools\pgsql\bin\pg_ctl.exe stop -D $cluster -m fast -w
```

4. Compare source inventory, user counts, memberships, grants, policy checks, export batches and duplicate fingerprints. Restore uses --no-owner and local role placeholders. Validate real ownership and managed role privileges separately. Reapply deletion requests and reconcile shipments and permissions since the backup. Keep integrations and outbound email disabled. Obtain separate approval and rehearse a [Supabase-aware migration](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore) to a fresh project before cutover. Never replay a raw dump over managed Auth or a live project. Reconfirm sign-in, tenant isolation, keys, notification settings and restore evidence. Securely retire retained recovery directories after approval.

## Rebuild and test without credentials

Use 64-bit Windows, .NET Framework 4.8, Node.js installed in Program Files and PostgreSQL Windows binaries. On this workstation the launcher is compiled and PostgreSQL 18.7 is installed locally under backup/tools. For disaster recovery retain reviewed source and verified installers independently. The expected SHA-256 for the [EDB 18.7-4 x64 archive](https://get.enterprisedb.com/postgresql/postgresql-18.7-4-windows-x64-binaries.zip) is C9BF7CEC5FC3943BD89A3212DB22D23394B1B14FA021432395BD1CBD05E77347. Verify with Get-FileHash before extraction. Extract pgsql/bin, pgsql/lib and pgsql/share under backup/tools. Use a supported client at least as new as the server. Rebuild and test from the repository root.

```powershell
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /r:System.Security.dll /r:System.Web.Extensions.dll /out:backup\ShipFlow.exe backup\ShipFlow.cs
node backup/vault.mjs Test
```

Test runs 001 in an isolated synthetic cluster, checks encryption, tampering, wrong password, seven-day selection and restoration into a separate database. It never loads .env.local or runs 002. A synthetic pass is not evidence of a hosted recovery point.
