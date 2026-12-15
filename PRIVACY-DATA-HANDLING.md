# Customer data handling • draft for owner and legal review

Use order data for shipping, exception review, duplicate prevention and merchant-directed support only. No marketing, resale, public lookup, AI processing or automated refusal of service. Merchant management must document notice, authority, consent where needed and a process for objections. A hold requires human review. Stop processing disputed orders until resolved. Confirm the [notice](PRIVACY-NOTICE.md), [agreement](MERCHANT-DPA.md) and [questionnaire](SHOPIFY-PRIVACY-AUDIT.md) before release.

## Data inventory and disposal

| Location | Data and purpose | Controls and proposed lifetime |
|---|---|---|
| Shopify and request memory | Order ID, reference, date, status, shipping name, phone, destination and order email where relevant to a mapping | Request only authorized stores. The UI receives shipping names and addresses, plus contact validation flags instead of phone and email. No durable recipient cache. Single-store managers can select alternate mappings, so list validation may need email. |
| Organization, batch and related database rows | Store, Shopify IDs and references, UTC time, actor, settings names, repeat reason, result and parent | 90 days after approved cleanup. References may identify people. No shipping workbook archive. |
| Review decisions | Scoped order digest, keyed shipping fingerprint, profile binding, decision, explanation, actor and timestamp | Approval expires after 30 days or a change of address or applicable profile. Cleanup removes expired details. Audit events are separate. |
| Audit, limits and receipts | Staff and action metadata, request buckets, webhook body digests | 180 days for audit. Successful receipts deduplicate for seven days. Expired limits require cleanup. |
| Retired shipments | SHA-256 of organization, shop and order ID | Pseudonymous and linkable. Retained beyond history for duplicate prevention until redaction or workspace removal. Review continuing need periodically. No batch reconstruction. |
| Privacy queue | Shop and sealed request references including order IDs | Restricted operator handling. Purge closed cases manually after clearance. Verify any earlier copies and permitted holds. |
| Configuration and Auth | Staff identity, factors, sessions, encrypted store credentials, business sender contacts and templates | Review on offboarding and deletion. Never put customer details in reasons, headers, fixed values, file names or notes. Check legacy headers for personal data before use. |
| Carrier files and backup media | XLSX and ZIP contain recipient data. Encrypted database archives include Auth and application records. | Download files are plaintext. Use managed encrypted storage and secure carrier transfer only. Purge copies and device history promptly. Independent archive target seven days, subject to a functioning task. |

Cleanup remains gated by a verified recovery drill and owner approval. See [database instructions](SUPABASE-OPERATIONS.md). There is no automatic litigation-hold engine. Suspend affected cleanup and preserve evidence separately with restricted access. Do not backfill deleted details on restore. Keep devices encrypted from first use and use managed cryptographic erasure on decommissioning. Deleting a file alone cannot guarantee SSD erasure.

## Rights and incident workflow

A designated operator checks privacy requests daily. Validate the requester with the merchant, locate the matching store and IDs, inspect queued cases and related exports, correct source information through the merchant, coordinate deletion with carriers and device owners, document deadlines and provide a secure response. HMAC verification and receipt acknowledgment do not complete the request. Reconcile missed events, erased duplicate markers, residual free text and restored backups. Follow [security operations](SECURITY-OPERATIONS.md) for escalation and Shopify reporting. Preserve evidence outside routine cleanup.

## Canadian review points

Determine jurisdiction per activity. Review [BC PIPA sections 34–35](https://www.bclaws.gov.bc.ca/civix/document/id/complete/statreg/03063_01) on safeguards and retention. If personal information was used to make a decision directly affecting someone, a minimum one-year obligation may apply. Review address decisions with counsel before enabling 30, 90 or 180 day cleanup. Document a lawful retention exception or revise the design where needed.

Assess [PIPEDA applicability](https://www.priv.gc.ca/en/privacy-topics/privacy-laws-in-canada/the-personal-information-protection-and-electronic-documents-act-pipeda/r_o_p/02_05_d_26/) including interprovincial and international commercial flows. Inventory Shopify, Supabase, Cloudflare, mail, carrier, backups and staff access locations. Record contracts, foreign access risks, transparency, safeguards, onward processing and deletion evidence following [OPC guidance](https://www.priv.gc.ca/en/privacy-topics/airports-and-borders/gl_dab_090127/). Do not assume Canadian residency.

Where PIPEDA applies, assess real risk of significant harm immediately. Report qualifying breaches to the OPC and notify affected individuals as soon as feasible after determining the breach, with other required notices. See the [OPC reporting form](https://www.priv.gc.ca/media/4844/pipeda_pb_form_e.pdf) and [breach regulations section 6](https://laws-lois.justice.gc.ca/PDF/SOR-2018-64.pdf). Keep records of every applicable breach for at least 24 months after determination in a separate protected register. Assess provincial obligations separately. These procedures need qualified review and operational evidence.
