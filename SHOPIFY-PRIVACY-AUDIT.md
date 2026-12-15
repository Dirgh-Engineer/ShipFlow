# ShipFlow protected customer data review
**14 December 2026 · Development evidence only · owner approval pending**

## Requested Shopify access

In Dev Dashboard → Apps → ShipFlow → Settings → Access requests → Protected customer data → Manage, select Customer data and **Name, Address, Email and Phone**. Keep read_orders only. Request access where required and verify field decisions before testing. See [Shopify requirements](https://shopify.dev/docs/apps/launch/protected-customer-data#requirements).

Suggested purpose statement — We use the recipient name and address to identify the destination and validate delivery eligibility. We use recipient phone for shipping labels. When an available template uses order email, we may request that field during review. Selected-order export requests email only when mapped. The 39-column website order template omits recipient email. We do not use them for marketing.

[Order.email](https://shopify.dev/docs/api/admin-graphql/2026-10/objects/Order) may identify the buyer. [MailingAddress.phone](https://shopify.dev/docs/api/admin-graphql/2026-10/objects/MailingAddress) comes from shippingAddress only. Verify that the carrier accepts buyer email, including for gifts. Check the actual carrier specification before release. [Queries](lib/shop.ts) request these fields during listing and selected-order retrieval, not just download. No customer-profile fallback. No live order or field approval verified.

## All 16 control decisions

Numbered sequentially by topic because Shopify's published list repeats a number. Match by wording. For partial or missing controls answer No if forced to choose today. Use N/A only where offered and applicability is documented. Do not certify a whole control from a local test.

| # | Topic | Recommended answer and evidence |
|---|---|---|
| 1 | Minimize | **Yes for the specified workflow.** [Order queries](lib/shop.ts) use order and shipment fields for eligibility and required labels. [Projection](lib/privacy.ts) removes contacts from JSON. Retain written carrier requirements. Reassess before adding other carriers. |
| 2 | Inform merchants | **Partial.** [Registration, connection and privacy screens](app/client.tsx) describe both contacts and [export warnings](app/orders.tsx) cover downloads. Complete and publish the [notice](PRIVACY-NOTICE.md) and document delivery. |
| 3 | Limit purpose | **Yes in reviewed paths.** [API](app/api/route.ts) and [Excel writer](lib/excel.ts) support shipping and duplicate checks. No marketing or unrelated reuse found. Restrict subsequent downloads contractually. |
| 4 | Apply consent choices | **Unresolved.** No customer preference synchronization. Determine lawful basis per market. Require merchant holds and stop affected reads before processing where consent is required. [Manual procedures](SECURITY-OPERATIONS.md). |
| 5 | Honor sale or sharing opt-outs | **Conditional N/A.** No sale or advertising path found. Check carrier, subprocessor and onward disclosures under applicable law. No automated opt-out enforcement. |
| 6 | Significant automated decisions | **Conditional N/A.** [Rules](lib/model.ts) flag file eligibility only. No automated order denial. Provide real manual shipping alternatives and reassess if decisions materially affect customers. |
| 7 | Merchant agreements | **No.** [DPA](MERCHANT-DPA.md) and notice drafted. Confirm legal roles, vendors, transfers, terms and signatures. Store acceptance evidence. |
| 8 | Retention | **Partial.** [App cleanup](lib/privacy.ts), [002](supabase/migrations/002_retention.sql) and [webhooks](app/api/webhooks/route.ts). Verify scheduled execution, queue closure, downloads, backup erasure and necessity of long-lived fingerprints. |
| 9 | Encryption in transit and at rest | **Partial.** [Session](lib/session.ts) restricts network origins, [shop module](lib/shop.ts) uses authenticated AES-GCM encryption with context binding. Verify infrastructure, endpoints and key rotation. XLSX files lack file encryption. |
| 10 | Encrypted backups | **Unverified.** [Provider and recovery checklist](SUPABASE-OPERATIONS.md). Free plan has no scheduled backups. [Independent encrypted backups](BACKUP-RECOVERY.md) passed a synthetic restore only. Verify an actual hosted archive, scheduled runs, endpoint encryption and secondary copies. |
| 11 | Separate environments | **Partial.** Development shop allowlist, synthetic browser orders and temporary hosted workspaces tested. Verify separate production projects, access, secrets and backups before launch. |
| 12 | Data loss prevention | **Partial.** [Template and cell handling](lib/excel.ts), minimized responses, warnings and [draft procedures](SECURITY-OPERATIONS.md). Approve managed devices, file transfer, retention and monitoring. No control over copies after download. |
| 13 | Restrict staff | **Partial.** [Server authorization](app/api/route.ts), [database grants](supabase/migrations/001_shipflow.sql) and [synthetic tests](tests/auth.test.ts) cover assigned stores, invitation-only enrollment, TOTP and revocation. Hosted configuration remains unverified. Review privileged operators, vendors, offboarding and access recertification. |
| 14 | Strong passwords | **Partial.** [App checks](lib/privacy.ts) require 15 characters and mixed classes. Verify [Auth settings](SUPABASE-OPERATIONS.md), existing users and all operator systems. |
| 15 | Access logs | **Partial.** [API](app/api/route.ts) writes protected access requests before retrieval and records exports. No proof of complete provider, direct database, downstream file or individual read logs. Configure protected collection, alerting and reviews. |
| 16 | Incident response | **Partial.** [Runbook](SECURITY-OPERATIONS.md) and sanitized events exist. Assign on-call owners, adopt the policy and rehearse. [Shopify API terms §6.2](https://www.shopify.com/legal/api-terms) require immediate notification within 24 hours of awareness of actual or suspected merchant data compromise. |

## Retention boundary

Delivery contacts are transient in normal app paths. Do not enter personal data into blank templates, free text or logs. Sender and staff contacts are separate stored business records. After approved cleanup, reviews expire at 30 days and 90-day-old detailed batches become pseudonymous SHA-256 references scoped to organization, shop and order ID. These remain personal data for review purposes. They block ordinary export even after history expires. They cannot authorize replay. Redaction or workspace deletion deliberately removes that protection. Reconcile external shipments, older purges and restores separately. Audit target is 180 days. Encrypted data request references require manual resolution and deletion. Verify real [privacy webhook](https://shopify.dev/docs/apps/build/privacy-law-compliance) delivery and complete applicable requests within 30 days.

## Evidence and release gates

[Unit](tests/unit.test.ts), [Shopify](tests/shopify.test.ts), [privacy](tests/privacy.test.ts), [Postgres](tests/postgres.test.ts), [browser](tests/browser.spec.ts) and [carrier](tests/flows.browser.spec.ts) tests passed with synthetic orders. [Hosted development](tests/hosted.mjs) verified Auth, tenant denial, eight API table restrictions and application-side expiry with disposable identities. No hosted migration, Cron run, production controls, carrier acceptance or legal compliance verified. Follow [database operations](SUPABASE-OPERATIONS.md) and [setup](SETUP.md).

Owner review should include applicable local law and contract requirements. Where UK GDPR applies, check [ICO processor contract guidance](https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/accountability-and-governance/contracts-and-liabilities-between-controllers-and-processors-multi/what-needs-to-be-included-in-the-contract/). Record reviewer, date, evidence location and exceptions for each control before submission.
