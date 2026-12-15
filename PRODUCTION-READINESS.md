> **Password-only release:** Follow [the current rollout plan](PASSWORD-ROLLOUT.md). Earlier Access, MFA, invitation, deployment and SQL directions below describe the previous release.

# Current V1 release

See [release gates and migration rollback](V1-RELEASE.md) for the current test results, Administrator permissions and private repository update. The following earlier assessment predates the session and permission releases.

# ShipFlow release decision • 14 December 2026

**BLOCKED for production. Ready for private staging preparation.** No merchant connection, public deployment, DNS change, purchase, repository upload, live SQL change or retention execution was performed. All order tests used synthetic inputs. A local comparison read the private carrier reference for layout only. Neither it nor the sanitized workbook belongs in release source.

## Acceptance matrix

Each status applies only to the scope on its row. A local pass does not establish a hosted pass.

| Phase and scope | Classification | Evidence or remaining gate |
|---|---|---|
| 1. Local regression and package configuration | COMPLETE AND TESTED | Existing UI and API extended. One 10 lb package, 14 × 14 × 14 inches, Pops and Candies, no PO Boxes. Profiles and defaults remain editable. No tenant data rewritten. |
| 1. Existing store and tenant state in hosted services | IMPLEMENTED BUT NOT VERIFIED | Recheck assigned sender, profile, template, test-store grant and synthetic test order after authentication upgrade. No provider reads of customer orders during the sprint. |
| 2. Classification and restrictions | COMPLETE AND TESTED | 264 table-driven destinations, two invariants, eight shipping and review tests. Four classes, pattern family and reason code, contextual French, US and Canadian formats, split fields, unchanged originals, restricted approvals and fresh checks. [Detection guide](ADDRESS-DETECTION.md). |
| 2. Carrier deliverability guarantee | NOT IMPLEMENTED | Local screening cannot validate that a carrier will deliver. Shopify supplies two shipping lines. The engine accepts additional lines and station data when present. |
| 3. Multi-store orders | COMPLETE AND TESTED | Assigned scopes, combined selection, paired store and Shopify IDs, order and recipient search, date, payment, fulfillment and exception filters, counters, refresh and pagination. Two simulated stores with overlapping numbers. Sync time is the last successful page fetch, not a background poll. |
| 4. Workbook, defaults and preview | COMPLETE AND TESTED | Private 39-column comparison, raw header spaces, print and layout XML, automatic and fixed mappings, phone validation, optional email, injection checks, duplicate protection, preview, store defaults and ZIP split at 851. [Carrier workflow](CARRIER-EXPORT.md). |
| 4. Carrier business acceptance | MANUAL CONFIGURATION REQUIRED | Confirm name-like header, service, sender, package, carrier-required fixed values and any customs details. Originals remain on the authorized device only. No invented declarations. |
| 5. History, reports and authorized repeats | COMPLETE AND TESTED | UTC storage, Vancouver date boundaries, reporting filters, expandable groups, source ID, mandatory reason and fresh order checks. Regeneration can differ. History totals count exported rows, dashboard shipment charts count originals. |
| 5. Failed download confirmation | NOT IMPLEMENTED | A batch records successful generation. Failures before commit have no completed batch. Failures after commit require manual history and carrier reconciliation. No client delivery receipt or historical file vault. |
| 6. Owner, Administrator and Employee | COMPLETE AND TESTED | Auth and isolated API tests exercise staff activation, store scope, denial, revocation, deactivation, invitation-only enrollment, TOTP, recovery and privilege boundaries. Staff roles require explicit assignments. Prior Viewer access is disabled. |
| 6. Real staff enrollment and mail | MANUAL CONFIGURATION REQUIRED | Preserve the existing confirmed Owner. Complete [admin setup](ADMIN-GUIDE.md), SMTP, OTP templates, Auth policies, assigned stores and edge allowlist. Test deactivation through both providers. |
| 7. Workspace UI | COMPLETE AND TESTED | Headless Edge covered desktop, 820 px tablet and 375 px mobile workflows, navigation restrictions, review, confirmation and downloads. |
| 7. Broader accessibility and device coverage | IMPLEMENTED BUT NOT VERIFIED | Perform keyboard, screen-reader, Safari and real-device acceptance, including wide tables, dialogs, connection failures and empty states. |
| 8. Local controls | COMPLETE AND TESTED | Auth guard, CSRF origin, session binding, TOTP/AAL2, 15-character password checks, IP/identity limits, authorization, PostgreSQL RLS and grants, request and archive limits, read-only Shopify queries, HMAC, state, replay checks, encryption, CSP and edge validation. See local tests below. |
| 8. Hosting and operational security | MANUAL CONFIGURATION REQUIRED | Verify HTTPS, headers, old sessions, provider password enforcement, revoked identity, logging, denial paths, repository history, monitoring, operator MFA, device policy and secret custody in staging. No formal penetration test. |
| 9. Data minimization and lifecycle logic | COMPLETE AND TESTED | Removed contact values from list projections. Stored order references, restricted decisions, pseudonymous duplicate markers, signed privacy events and isolated expiry tests. Shop redaction matches exact domain tokens, preserving other shops in combined events. |
| 9. Live cleanup and legal approval | BLOCKED | Real recovery, privacy review, holds and owner sign-off required first. Proposed review detail 30 days, history 90, audit 180. Dashboard shows the latest 200 events. No claim of legal compliance. [Privacy guide](PRIVACY-DATA-HANDLING.md). |
| 10. Encrypted synthetic recovery | COMPLETE AND TESTED | Independent Windows utility passed isolated PostgreSQL restore, encryption, integrity, wrong password and retention checks. |
| 10. Hosted backup and daily automation | BLOCKED | Session pooler rejected password authentication before dump. No verified hosted archive or recovery marker. No production backup schedule verified. [Recovery procedure](BACKUP-RECOVERY.md). |
| 11. Local Worker compatibility | COMPLETE AND TESTED | Isolated OpenNext build and workerd gate tests plus separate synthetic 39-column ExcelJS and AES-GCM round trips. See [deployment](DEPLOYMENT.md) for tested versions and probe limits. |
| 11. Free hosting fit | BLOCKED | Worker Free CPU allowance is 10 ms. Local Node process CPU exceeded it even for one order. The environments differ. Staging must measure actual CPU, memory, concurrency and subrequests. No free hosting guarantee. |
| 11. Private GitHub, Access and approved launch | MANUAL CONFIGURATION REQUIRED | Inherited parent Git root. Never stage this tree. Use the allowlisted copy tool in an independent location. Protect the entire hostname, disable alternative origins and require signed employee identity. Only exact POST /api/webhooks bypasses interactive Access. |
| 12. Reliability | COMPLETE AND TESTED | Synthetic throttle, page cursor, bounded retry, duplicate, competing write and audit-only race tests. Generate all files before the revision-checked commit. A stale business revision blocks the write. |
| 12. Production scale and outages | IMPLEMENTED BUT NOT VERIFIED | Limit of 1,000 recent accessible orders per store and 2,000 per export. A 12 MB organization state guard protects writes. Monitor retained hashes, projection rewrite cost, rate limits, token refresh races and network errors. Load-test both stores concurrently. |
| 13. Local QA | COMPLETE AND TESTED | Results below. Hosted identity, actual Shopify integration and cloud tests deliberately excluded. |
| 14. Operational documents | COMPLETE AND TESTED | Guides prepared and local SQL rehearsal blocks exercised. Provider steps and policies still need human acceptance. |
| 15. Release assessment | COMPLETE AND TESTED | Release gates and local evidence recorded here. Actual release remains prohibited without authorization. |

## Validation record

- TypeScript, ESLint and Next.js 16.5.1 webpack production build passed.
- Vitest passed **341 of 341** across 12 suites. Includes local PGlite simulation of PostgreSQL permissions, RLS, session and receipt RPCs, isolated retention, tamper checks, Shopify mocks, authorization, workbook generation and reporting. The 264 destination cases exercise both package settings. No live Supabase, SMTP or Shopify test is included.
- Playwright passed **12 of 12** using the built UI and isolated synthetic API. Run `node scripts/test-built.mjs` after build. A development run timed out while the template page reloaded. The subsequent built-UI run passed. These are browser tests with simulated provider responses.
- App and optional, patched OpenNext lab npm audits returned zero known findings. The scoped security scanner found no matches. These checks cannot prove the absence of secrets in history or detect every vulnerability. Review [rotation procedure](SECURITY-OPERATIONS.md) before source transfer.
- The local Worker snapshot rejected forged Access identities with 403 and unsigned webhooks with 401. Separate Worker test files with 1, 100 and 850 synthetic shipments reopened successfully. The actual master comparison runs on Node. Repeat the adapter build and all tests on the exact release candidate.
- The Windows test drill passed. Actual hosted database backup failed before a dump. A successful local drill cannot substitute for that missing archive.

## Files and architecture

- Interface and routes under app include client, auth-panel, orders, reports, style, API and webhooks. Next proxy and next.config.ts enforce the edge boundary and browser headers.
- Business logic under lib includes address, model, shipping, reporting, privacy, excel, shop, request, session, auth, authz and cloud-access. Authorization precedes store operations. Cached settings use organization state with compare-and-swap updates. No durable recipient cache.
- Database work includes reviewed 002, schedule_retention.sql, new 003 and 004, plus verify_security.sql. Tests include auth, auth-db, cloud-access, review, address, reporting, carrier, Shopify, privacy, PostgreSQL, conflict, unit, browser and local performance fixtures.
- Release preparation includes deploy examples and lab, wrangler.jsonc, proxy.ts, scripts/security-scan.mjs, scripts/release-copy.mjs, scripts/test-built.mjs, .gitignore, .env.example, package manifests and Playwright settings. [README](README.md) indexes the guides.

## Required owner sequence

1. Follow [backup recovery](BACKUP-RECOVERY.md) on the protected Windows account. Check pooler credentials locally. Use UpdatePassword, RestoreTest, review evidence, then Schedule. Verify that a missed run catches up and monitor daily. No password should be sent in chat.
2. After successful recovery and approval use [Supabase operations](SUPABASE-OPERATIONS.md) on the intended staging project. Run 003 then 004 and 005 separately after existing 001 and verify all eight tables plus RPC grants. No rerun of 001. Defer 002, Cron and SHIPFLOW_RETENTION_ENABLED until separately cleared.
3. Complete [owner setup](ADMIN-GUIDE.md). Run private staging with synthetic identities and orders. Verify both store scopes and active session termination. Confirm existing Shopify app distribution, read_orders, approved protected fields and exact permanent domains. Never infer Shopify domains from brand names.
4. Use [deployment gates 1–5](DEPLOYMENT.md) for a clean private release copy, Access, runtime settings, hosting decision, staging tests and rollback. The proposed origin is https://shipflow.smoke2snack.com with Shopify callback /api and signed webhook path /api/webhooks. Get explicit approvals before DNS, deployment, spending or merchant authorization.
5. Complete carrier review, incident drill, privacy documents, retention decision and operational alerts. Keep Access restricted if any check fails. Verify the private service with the owner's workstation offline. Do not restore a prior build that bypasses MFA or assigned-store checks.

Allow roughly **6–12 hours of operator and staging work** assuming readily available accounts, valid credentials and a compatible host. This excludes third-party reviews, legal work, the next scheduled backup observation and any engineering to meet hosting quotas. No platform, legal or delivery guarantee is implied.
