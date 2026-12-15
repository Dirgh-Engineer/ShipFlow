# ShipFlow V1.0

One existing Owner controls Administrator appointments. Staff onboarding requires the [password-only rollout](PASSWORD-ROLLOUT.md).

Private shipping workspace for Smoke2Snack and SnackPlug. Release is on hold. See [production readiness](PRODUCTION-READINESS.md) for verification boundaries and required approvals.

## Local development

Use Node 22 LTS and npm on a trusted device. Keep the existing private environment outside source control. Refer to [.env.example](.env.example) for names and [setup](SETUP.md) for local settings. Never run a hosted identity test as a shortcut. The old hosted harness is retired.

```powershell
npm.cmd ci
npm.cmd run check
npm.cmd run lint
npm.cmd test
npm.cmd run build
npm.cmd run scan
npm.cmd audit
npm.cmd run dev -- --webpack --hostname 127.0.0.1 --port 3000
```

For a repeatable headless Edge run after the build, use `node scripts/test-built.mjs`. It starts and stops a separate production UI on loopback port 3197 with provider credentials disabled. This avoids hot reload during workbook tests.

In a second terminal run `npm.cmd run test:browser`. Tests run the interface through a temporary synthetic API on loopback port 3100. Keep the main application at http://localhost:3000. Do not point automated tests at hosted stores. Private master comparison tests require the local reference files described in [carrier export](CARRIER-EXPORT.md). No spreadsheets belong in Git.

## Architecture

Next.js App Router renders a role-aware React workspace. The same-origin POST API handles authenticated operations. GET /api completes owner-authorized Shopify OAuth. POST /api/webhooks validates raw signed deliveries. The password-only release uses Supabase email and password with server-verified membership and session revocation. See [rollout requirements](PASSWORD-ROLLOUT.md). Server-only code reads Supabase using scoped authorization and a private key. A revisioned organization snapshot commits settings, history and duplicate guards together. RLS and explicit grants deny direct business-data access. This design assumes modest internal workloads. Monitor snapshot size and write contention.

Shopify GraphQL reads shipping fields on demand. Server-side eligibility checks precede ExcelJS workbook generation. Multi-store files are bundled in memory. History holds order references instead of workbook contents. Reporting uses Vancouver dates. No fulfillment mutation is required.

## Operations

- [Employee workflow](EMPLOYEE-GUIDE.md) · [Owner and administrator procedures](ADMIN-GUIDE.md) · [Address detection](ADDRESS-DETECTION.md)
- [Deployment and rollback](DEPLOYMENT.md) · [Database changes](SUPABASE-OPERATIONS.md) · [Backup and recovery](BACKUP-RECOVERY.md)
- [Security operations](SECURITY-OPERATIONS.md) · [Privacy handling](PRIVACY-DATA-HANDLING.md) · [Shopify questionnaire](SHOPIFY-PRIVACY-AUDIT.md)

The cloud service must run independently of any workstation. The independent Windows backup job still needs an available, protected computer.
