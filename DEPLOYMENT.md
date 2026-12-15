> **Password-only release:** Follow [the current rollout plan](PASSWORD-ROLLOUT.md). Earlier Access, MFA, invitation, deployment and SQL directions below describe the previous release.

# Private ShipFlow deployment

**Production hold.** No infrastructure, subscription, repository, DNS record, Shopify version, production connection or hosted migration was changed by this procedure. An authorized release requires all gates below. The proposed hostname is `shipflow.smoke2snack.com`. Employees should need only a browser and an authenticator. The application and its TLS gateway run on cloud infrastructure. A Windows backup scheduler is an independent operation.

## Platform decision

The first choice to evaluate is the existing Next.js application on a Cloudflare Worker with Access. The [current Cloudflare Next.js guide](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/) recommends the beta vinext toolchain for new migrations. This sprint retained Next.js and used [OpenNext](https://opennext.js.org/cloudflare) in a separate compatibility lab. Next 16 Node middleware support is experimental there, so repeat all authentication and path tests on a locked staging hostname before trusting the adapter.

| Component | Evidence and decision |
|---|---|
| Workers Free | [Account limits](https://developers.cloudflare.com/workers/platform/limits/) list 100,000 requests/day, 10 ms CPU per request, 128 MB per isolate, 50 subrequests per invocation, six simultaneous outgoing connections and one second startup. Worker code is limited to 64 MiB uncompressed. Free zones allow 100 MB request bodies. An individual static asset is limited to 25 MiB. Dynamic XLSX responses use memory, not the static asset allowance. Never cache them publicly. |
| Excel and CPU | Local Node measurements of the blank master with synthetic orders took approximately 47, 16 and 31 ms of process CPU at 1, 100 and 850 shipments in one run. These are diagnostic measurements, not Cloudflare metering. Real CPU includes JWT validation, SSR or API work, encryption, archive validation, Excel and ZIP generation. Peak memory includes simultaneous requests, snapshots, decompressed XML, response buffers and multipart exports. The Free CPU limit is a serious risk even for small files. No production suitability or $0 operating guarantee. |
| Local compatibility | An isolated sprint snapshot built using Next 16.5.1, OpenNext 1.21.0 and Wrangler 4.173.1 on Windows. The adapter warned that Windows support is incomplete. Local workerd refused a forged identity on login, dashboard, API and icon routes. Unsigned POST to the exact webhook path reached the HMAC check and returned 401. A separate synthetic Worker successfully wrote and reopened 39-column files of 1, 100 and 850 rows, including fixed values, plus AES-GCM encryption round-trip. The crypto probe required passing UTF-8 bytes explicitly. The actual master layout is tested separately on Node. No hosted Worker, real IdP session, Shopify, Supabase or production bundle was exercised by these probes. |
| Cloudflare Access | [Zero Trust Free](https://www.cloudflare.com/plans/zero-trust-services/) is offered for teams below 50 users. Review the [self-serve agreement](https://www.cloudflare.com/terms/), [Developer Platform terms](https://www.cloudflare.com/service-specific-terms-developer-platform/) and [Zero Trust terms](https://www.cloudflare.com/service-specific-terms-zero-trust-services/) for the organization. The agreement allows entity acceptance. No personal-use-only restriction was identified for this internal workload. Do not collect payment card data on Free services. Confirm service terms, processing locations and vendor agreements with the owner. |
| Existing Supabase and GitHub | [Supabase Free](https://supabase.com/pricing) lists a 500 MB database, 5 GB egress, a two-active-project limit and pausing after a week of inactivity. No managed scheduled backups. Check [Supabase terms](https://supabase.com/terms), project usage and commercial terms before onboarding. [GitHub Free for organizations](https://docs.github.com/en/get-started/learning-about-github/githubs-plans) includes private repositories with limited features. Enforce local review and scanning even where platform controls are unavailable. |
| Escalation only | [Workers Paid](https://developers.cloudflare.com/workers/platform/pricing/) starts at US$5/month plus applicable usage. It raises CPU limits, while isolate memory stays limited. A dedicated cloud Node host avoids the Worker CPU budget. A [DigitalOcean Basic Droplet](https://www.digitalocean.com/pricing/droplets) with 2 GiB RAM and 1 vCPU lists US$12/month plus extras and tax. [DigitalOcean terms](https://www.digitalocean.com/legal/terms-of-service-agreement) explicitly cover organizations. Confirm capacity and terms with the owner. An existing approved always-on company cloud host with spare capacity may avoid incremental compute cost. Neither alternative was provisioned. |

Shopify GraphQL and Supabase Auth/PostgREST both use outbound HTTPS. Count all retries, token refreshes, signing-key lookups and database operations toward subrequests. Measure two-store listing, maximum combined exports, repeated requests and a cold start. [Workers Node compatibility](https://developers.cloudflare.com/workers/runtime-apis/nodejs/) supports crypto and Web Crypto, but package APIs require real runtime testing. [Runtime variables](https://developers.cloudflare.com/workers/runtime-apis/nodejs/process/) require Node compatibility with the configured date. Watch for stale builds, SSR traces and edge logs that include OAuth query parameters.

## Gate 1 · Recovery, source and dependencies

1. Verify a real encrypted hosted backup and an isolated restore per [backup operations](BACKUP-RECOVERY.md). Preserve TOKEN_KEY independently. Document who can restore if the original PC is unavailable. Resolve any vendor and legal blockers.
2. Use a separate development or staging project with synthetic customers. Review [003 staff security](supabase/migrations/003_staff_security.sql) and [004 webhook receipts](supabase/migrations/004_webhook_receipts.sql) against 001. After approval and backup verification run each complete SQL file separately as postgres in SQL Editor, first 003 then 004 then [005 session lifetime](supabase/migrations/005_session_lifetime.sql). Verify restricted RPC execution, AAL2 membership policy, session revocation and webhook replay handling. Confirm that service_role can claim and complete a synthetic receipt and that anonymous and authenticated client roles cannot execute the RPC. Existing projects must not rerun 001. Keep 002, its schedule and the lazy retention flag on hold until separately approved. Consult [Supabase operations](SUPABASE-OPERATIONS.md).
3. This Windows workspace inherits a Git root at the drive level. **Do not run git add, commit or push from here.** In a trusted terminal run `node scripts/security-scan.mjs`. For a new, clean candidate choose a destination that does not exist and is outside every parent Git root, for example `node scripts/release-copy.mjs D:\ShipFlowRelease`. The script copies an allowlist of project file types only, does not copy Git history, and will stop if the destination has a Git ancestor. Inspect every file manually. No spreadsheet, invoice, backup, log, DB export, credential file, local runtime, provider configuration containing secrets or private certificate may be included. Keep .env.example blank.
4. After repository authorization, create a **private** empty repository under the organization, require MFA, use least-privilege reviewers and disable preview deployments and automatic deployment hooks. In the clean candidate only run `git init -b main`, verify `git rev-parse --show-toplevel` equals that directory, then stage only the reviewed inventory. Review `git diff --cached --name-only` and run the checks below before any separately authorized commit or push. Do not put a token in the remote URL. The scanner checks current source, browser artifacts, tracked risky file types and selected patterns and environment values. It cannot rule out leaks in older revisions, remote logs or screenshots.
5. In a clean Linux build environment use a patched supported Node LTS and npm. Use synthetic build-time settings only. Set `APP_URL=http://localhost:3000` for loopback UI tests. Run the following checks. The private master comparison skips when the private fixture is absent. Run that comparison separately in a trusted offline workspace.

```sh
npm ci
npm audit --audit-level=moderate
npm run lint
npm run check
npm test
npm run build
node scripts/security-scan.mjs --release
```

Run the browser suite with a loopback UI on port 3000 and the synthetic test adapter on 3100. Never send these tests to production. Test account invitation, password reset, MFA, role and store revocation, grouped downloads, retry behaviour, expired sessions and emergency rollback on the final staging artifact. If staging requires a new service, domain or authorization, stop before provisioning.

## Gate 2 · Private identity boundary

1. Confirm control of the proposed domain, DNS change procedure, zone plan and rollback records. Do not change the existing storefront apex or www records. In Cloudflare Zero Trust connect the approved identity provider. Require verified individual accounts and MFA. Review Access and identity provider session lifetimes separately. They may require earlier authentication than the 30-day ShipFlow maximum. Never bypass edge authentication to extend a session. Never allow an entire email domain or Everyone on the main application.
2. In Access → Applications create a self-hosted application for the **entire** exact production hostname. Include only the approved employee emails or a tightly controlled IdP group in a single Allow policy. Require the approved provider and its MFA controls. Revoke membership and both provider sessions on departure. Record the team domain and this application's audience tag. Do not use a service token or a different application's audience for employee traffic. [Policy evaluation](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/) is deny by default.
3. Only the Shopify webhook requires an unattended endpoint. Configure a more specific application for the path `/api/webhooks` on the same hostname with Bypass for Shopify delivery. Avoid wildcard paths. Cloudflare [path precedence](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/app-paths/) means child paths can inherit broader matching. Add an edge block for descendants of that path and methods other than POST there. The app independently exempts only exact POST and verifies Shopify HMAC over the original body. Never bypass /api or authentication pages. If the Access configuration cannot safely restrict this path, stop.
4. Keep the OAuth redirect GET /api behind the ordinary employee Access policy. A ShipFlow Owner or Administrator with Shopify installation permission initiates the flow from an authenticated browser. Check that the browser retains Access and ShipFlow cookies, OAuth state and Shopify HMAC through the return. If Access expires, restart sign-in and the installation. Never weaken the API policy to accommodate a failed callback.
5. Set HTTPS-only delivery. Turn off public caching on this hostname, including application responses, callbacks, errors and files. Avoid transformations of webhook bodies. Do not log cookies, JWTs, query strings, webhook bodies, addresses, downloads or passwords. Disable alternative URLs, testing tunnels and development hostnames. Do not expose a direct origin port. The application checks the original Host, HTTPS scheme and [Access assertion](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/) signature, trusted issuer, app audience, time bounds, human email and subject. A missing configuration or identity fails closed for cloud employee routes. Only trusted infrastructure may set Host and forwarded protocol. An HTTP loopback APP_URL is exclusively for isolated local testing.

## Gate 3 · Runtime configuration

Set only on the selected server or Worker using its secret manager. Never use NEXT_PUBLIC_ for these values, commit a populated env file, or paste keys into a command line, ticket or chat.

| Variable | Production value |
|---|---|
| APP_URL | `https://shipflow.smoke2snack.com`, no trailing slash |
| CF_ACCESS_TEAM_DOMAIN | Exact team hostname ending in .cloudflareaccess.com, with no scheme or path |
| CF_ACCESS_AUD | Audience of the main employee Access application |
| SHIPFLOW_ORG_ID | Existing approved organization UUID, independently confirmed by its owner |
| SHIPFLOW_DEMO | false |
| SHIPFLOW_RETENTION_ENABLED | Leave unset until backup, restore, retention and deletion approvals are complete |
| SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY | Correct project HTTPS URL and publishable API key |
| SUPABASE_SECRET_KEY | Preferred secret server API key. SUPABASE_SERVICE_ROLE_KEY is a legacy alternative. Configure only one |
| SHOPIFY_CLIENT_ID and SHOPIFY_CLIENT_SECRET | Credentials of the existing approved standalone app, server only |
| SHOPIFY_SCOPES | read_orders only |
| SHOPIFY_ALLOWED_SHOPS | Comma-separated permanent myshopify.com domains in wrangler.jsonc. Keep the test domain. Add verified domains for Smoke2Snack and SnackPlug only after distribution, protected customer data access, signed webhook delivery, exposed credential revocation and Owner approval are confirmed. Never infer domains from brand names. |
| TOKEN_KEY | Existing 32-byte AES secret encoded as base64. Preserve separately from DB backups. Replacing it blindly makes existing encrypted records unreadable |

Set Supabase Auth → URL Configuration Site URL to the above origin. Add only `https://shipflow.smoke2snack.com/register` and `https://shipflow.smoke2snack.com/forgot` as production redirect URLs. Remove wildcard and unrelated localhost entries from production. Disable public signups and anonymous sign-ins. Require email verification, 15+ character passwords with all character classes, TOTP enrollment and verification. Configure [custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp) before invitations. Default delivery is team-only and severely limited. Use the invite email template with `{{ .Token }}` and a regular link to /register. Recovery email must similarly provide the OTP and a regular link to /forgot. Never embed OTPs in URLs. Check [exact redirect guidance](https://supabase.com/docs/guides/auth/redirect-urls). Validate that the owner has an existing confirmed workspace and that revocation prevents subsequent actions.

In the existing Shopify app create an approved new standalone configuration version only when authorized. Use the proposed origin as App URL, `https://shipflow.smoke2snack.com/api` as the [exact OAuth redirect](https://shopify.dev/docs/apps/build/authentication-authorization/access-tokens/authorization-code-grant), and `https://shipflow.smoke2snack.com/api/webhooks` for customers/data_request, customers/redact, shop/redact and app/uninstalled. Keep read_orders alone and confirm protected data permissions for name, address, phone and order email where used. Confirm Shopify distribution eligibility for the two stores before installation. Do not create a second Shopify application or enable live stores during staging.

## Workers Builds settings

Use the repository root, Node 24 LTS and npm with dev dependencies. Match the Worker name shipflow-private. Build with `npm ci --include=dev && npm run build:cloudflare`. Deploy only after approval with `npm run deploy:cloudflare`. Keep the regular build script unchanged because OpenNext invokes it internally. Never deploy lab probes. Keep preview and default URLs disabled.

## Gate 4 · Local Worker lab, no deployment

Use a separate disposable copy of the clean release candidate with no real environment files, account credentials, customer workbooks or provider config. OpenNext and Wrangler are pinned in the root lockfile. Include dev dependencies during installation. These commands are for a trusted Linux lab. Run from the disposable root after npm ci. Disable telemetry, remote development and cloud bindings. Nothing under deploy/lab belongs in a production route.

```sh
export CI=true WRANGLER_SEND_METRICS=false NEXT_TELEMETRY_DISABLED=1
export APP_URL=https://shipflow.example.invalid
export CF_ACCESS_TEAM_DOMAIN=shipflow-qa.cloudflareaccess.com
export CF_ACCESS_AUD=synthetic-aud
export SHIPFLOW_ORG_ID=74315cce-a284-446f-9457-d90d38f2c99c
npm run build:cloudflare
cp deploy/lab/probe.mjs.example probe.mjs
cp deploy/lab/probe-excel.ts.example probe-excel.ts
cp deploy/lab/test-export.mjs.example test-export.mjs
cp deploy/lab/worker-test.jsonc.example worker-test.jsonc
node probe.mjs
node test-export.mjs
npm audit --audit-level=moderate
```

The first probe runs the built application locally and must show 403 on unauthenticated protected HTTPS routes, 401 on an invalid webhook and 200 for loopback login. The second invokes a separate synthetic Worker without any business API. Check HTTP 200, entry count and readback. Do not publish the probe files. The lockfile pins patched Terser 5.51.3. Recheck npm audit after adapter updates.

[wrangler.jsonc](wrangler.jsonc) is deliberately unrouted. It disables [workers.dev](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/) and [version URLs](https://developers.cloudflare.com/workers/configuration/previews/), requires Worker-first asset handling, disables URL-based HTML rewriting, and disables default observability. Runtime logs can contain personal data. Configure minimum redacted monitoring separately. Do not rely on the build alone to prove route security.

## Gate 5 · Authorized launch only

Choose **one** deployment backend after approval. Cloudflare Access and ShipFlow Auth are mandatory in both cases. Configure secrets separately for staging and production. Do not point development assets or a test project at the production URL.

### Option A · Worker pilot

1. Reproduce the approved adapter build in a clean release checkout without the probe files. Pin and review the adapter lockfile. Configure Access first. With explicit deployment approval create the unrouted Worker using the reviewed Wrangler config and `npm run deploy:cloudflare`. Confirm no workers.dev or version URL exists. Set each runtime secret by name via the Cloudflare dashboard or an interactive `npx --no-install wrangler secret put VARIABLE_NAME` prompt. Never expose values in arguments. Keep all routes unbound until the configuration has been reviewed.
2. With separate DNS approval, configure only a private Access-protected staging hostname as the sole Custom Domain in Wrangler routes. Use that exact HTTPS origin, audience and staging data. Rebuild and release, then test the access gate from authenticated and unauthenticated clients. Confirm cold-start success, no public caching, signed callback handling, all webhook validation, no origin bypass, realistic concurrent export performance, maximum combined batch size, throttled Shopify retries, upload rejection and error recovery.
3. Measure real CPU p95/p99 and memory with the production adapter and quotas. Confirm no subrequest failures, CPU errors, out-of-memory or evictions. Stop if the Free plan is unreliable. No automatic paid upgrades. If approved for production, substitute the production hostname only, with production-specific secrets, governance and an independent environment. Keep a known-good, private rollback version and repeat gate checks before any merchant onboarding.

### Option B · Private cloud Node origin

1. After owner approval provision or use a patched, isolated Linux cloud host. No inbound app port or public origin. Use an approved restricted management channel. Install supported Node LTS and cloudflared from trusted sources. Create a non-login shipflow service identity. Build the approved revision in CI on matching Linux and transfer the reviewed production runtime and required dependencies to a read-only version directory under /srv/shipflow/releases. Do not include .env files, source credentials, lab binaries, uploaded fixtures or caches from another environment. Set /srv/shipflow/current to this approved revision. Prepare a writable .next/cache for the service only.
2. Deliver server variables through a managed secret store to /etc/shipflow/runtime.env, root-owned mode 0600, excluded from backups and signatures. Install [the systemd example](deploy/shipflow.service.example) as /etc/systemd/system/shipflow.service after checking the Node path. Run `sudo systemctl daemon-reload`, `sudo systemctl enable --now shipflow.service`, and `sudo systemctl status shipflow.service`. Verify only 127.0.0.1:3000 listens and direct public connections are impossible. A direct HTTP request without verified identity must fail.
3. Provision an [outbound Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/) on that host. For a locally managed tunnel install [the example](deploy/cloudflared.yml.example) with the assigned UUID and a separately protected credential file. Preserve the exact Host and original HTTPS forwarded protocol. Validate [ingress rules](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/local-management/configuration-file/) using `cloudflared tunnel ingress validate` and confirm a final catch-all 404. Use a supervised connector. Never create an unprotected Quick Tunnel.
4. Once the Access policy exists and DNS changes are approved, route only shipflow.smoke2snack.com to the named tunnel. Limit DNS writes to this one record. Test access from a network outside the origin, then confirm private authorized access and signed integrations. Access, authentication and hosting continue independently when the owner's PC is off. Backup execution still depends on the separate recovery machine.

## Release verification, monitoring and rollback

- Try the hostname anonymously, with a non-allowlisted account, a revoked identity, wrong audience, expired token, direct IP, incorrect Host, forged x-shipflow-email and all previous/default deployment URLs. No business content may be returned. Check static files, RSC paths, GET /api and POST /api. Confirm that only an exact valid signed webhook is accepted without interactive Access.
- Verify matching Cloudflare and Supabase emails, required MFA, assigned stores only, employee restrictions, live revocation, no RLS leakage, successful synthetic export, duplicate and re-export gates, no Shopify writes and no public caching. Do not allow a live store until owner approval and signed-off QA.
- Monitor daily for unusual login rejection, session or access failures, missing events, repeated invalid webhook signatures, API throttling, spreadsheet generation failures, export races, 5xx rates, CPU and memory errors, Supabase usage or pauses, certificate expiry, tunnel health and missed backup or retention checks. Set alerts for the named on-call operators. Forward redacted event types, counts and timestamps only. Review Access logs under restricted access and retain them only as approved.
- On failure restrict Access to responders, suspend exports, preserve non-sensitive evidence, retain pending privacy obligations, and reconcile batches already recorded. Restore the prior approved Worker version in Workers → Deployments or switch the Node current symlink back to the known-good release and restart the service. Verify the prior version still enforces the same authentication barrier, store assignments and compatible DB schema. If it does not, keep the service unavailable. Roll back only approved DNS and provider settings. Never reopen an old public route, overwrite the database, undo deletion requests or blindly retry interrupted exports. Follow [security operations](SECURITY-OPERATIONS.md) and [recovery](BACKUP-RECOVERY.md).
