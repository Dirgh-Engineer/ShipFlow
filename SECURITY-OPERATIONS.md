> **Password-only release:** Follow [the current rollout plan](PASSWORD-ROLLOUT.md). Earlier Access, MFA, invitation, deployment and SQL directions below describe the previous release.

# ShipFlow security operations and incident response

**Draft for owner approval · 14 December 2026**  
This is a proposed operating procedure. No adoption, external notification or completion of the tasks below is implied.

## Ownership and adoption

Before real customer data is allowed, assign a service owner, security lead and alternate, privacy lead, database operator and merchant contact. Record full names, secure contact channels, escalation coverage, approval date, training and the next review date in a restricted register. Assign a backup for each duty. Document who can make containment, preservation and notification decisions.

## Prevent loss

1. Use separate Supabase projects, Shopify credentials, token keys, role grants and log destinations for development and production. Use synthetic orders in development. Verify deployment targets before running tests. Keep production records and screenshots out of source control, developer tools, chat and test fixtures.
2. Grant access to named accounts only. Require a business reason, approver, role and end date. Invite employees only to assigned stores. Reserve all-store access for administrators and the Owner. Require TOTP for every account. Disable a departing employee in ShipFlow, remove Access eligibility and revoke both identity-provider and Supabase sessions. Test denial with an existing session. Reserve shipping roles for fulfillment staff. Review grant changes weekly, all privileged access monthly and revoke access immediately on departure. Include Supabase, hosting, repository, support and backup operators. Require MFA for privileged accounts and verify password policy at the identity provider.
3. Store secrets in a restricted secret manager. Keep backup keys separately protected and test recovery. Re-encrypt ciphertext before planned key replacement. On compromise revoke affected sessions and tokens and require new authorization. Do not restore compromised credentials.
4. Restrict exports to approved encrypted devices and storage. Confirm the destination carrier, shipping purpose, selected orders and mapped columns before download. Prohibit unapproved email, public links, unmanaged sync, removable drives and shared credentials. Remove temporary files and stale downloads when the shipment purpose ends. Assign device controls and record exceptions.
5. Keep upload templates blank. Check names, headers, settings and descriptions for customer data. Review older templates and replace unsafe originals. Restrict outbound traffic to approved vendors. Review new analytics, subprocessors, exports and automated decisions before enabling them.
6. Honor holds and objections communicated by merchants. Exclude affected orders from processing, pause the relevant workflow if necessary and use a human reviewer for shipping exceptions. Do not treat an address flag as automatic refusal of service. Verify applicable lawful basis, consent and sharing choices before resuming. There is no persistent customer preference engine in this version.

## Retention, rights and backups

- Review and approve each retention period and exception before enabling production cleanup. Verify a real hosted backup and isolated recovery first. Apply [002](supabase/migrations/002_retention.sql) after 001 in a staging database. Validate with synthetic old and recent records. Configure [Supabase Cron](https://supabase.com/docs/guides/cron) and review the [schedule](supabase/schedule_retention.sql) before running it. Monitor successful execution daily, including after migrations and restores. Escalate failures or skipped runs. Do not treat the presence of SQL as proof a job ran.
- Assign a queue owner. Review privacy requests daily. Record request ID, store, received date, verification, deadline, owner, completion and any documented exception in a restricted case register. Never paste raw request bodies in tickets. Verify identity and requester authority before releasing information. Report only records for that store and affected order IDs through an approved secure channel. Delete resolved queue payloads and retain only the approved minimal evidence.
- Test valid and invalid signatures, retries, duplicate deliveries, partial failures and redaction of disconnected shops. Check organization state, relational projections, audit copies, stale account records, uploaded files, merchant downloads and subprocessors. Avoid deleting another store's data in a shared organization. Reconcile offboarding even if a webhook fails. Preserve any legally required records under restricted access with a documented reason and review date.
- Follow [Shopify's privacy webhook guidance](https://shopify.dev/docs/apps/build/privacy-law-compliance) on completing requests within 30 days and store deletion after uninstall. Track uninstall deadlines from uninstall, not from eventual webhook processing. Acknowledge receipt separately from actual completion.
- Inventory backups, portable exports, local copies and provider snapshots. Verify encryption, access reports, retention, restore permissions and deletion behavior. Test recovery in an isolated restricted environment. Reapply deletion requests before restored data can be served. Record scope, date, recovery time, gaps and sign-off. Never copy live data to ordinary development.

## Detection and escalation

Forward only sanitized events to a restricted destination. Remove query strings, cookies, authorization headers, workbook bodies, names, email, phone and addresses at the proxy, application, tracing and error-reporting layers. Never forward raw Shopify callback URLs. Use protected audit records for identity and tenant correlation. Assign a reviewer and document each review, decision and follow-up.

| Signal | Proposed response |
|---|---|
| Unexpected access to a different merchant, customer file sent to the wrong destination, leaked secret | Immediately page security and privacy leads. Treat suspected disclosure as critical. |
| Any unexpected bulk export or burst of smaller exports | Check actor, scope, business approval and device. Suspend access when unexplained. ShipFlow emits export.bulk at 100 rows. Smaller patterns require separate monitoring. |
| Repeated auth.failed, request.limited, access.denied, oauth.rejected or webhook.rejected | Investigate account and edge activity. Do not put raw identifiers in general logs. |
| webhook.failed, api.failed, export.failed, retention job failure or audit gap | Check availability, retries, integrity, job age and lost events. Escalate unresolved risks. |
| privacy.request | Assign a case and confirm receipt, handling and closure. |

Proposed cadence is immediate escalation for suspected exposure, daily access and queue review, weekly trend review and a quarterly exercise. Document alert routing and a successful test before representing monitoring as operational.

## Incident procedure

1. **Identify and classify.** Open a restricted incident record with UTC time of first awareness, reporter, affected systems, merchants, data categories, priority and owner. Critical includes actual or suspected unauthorized disclosure, credential compromise or isolation failure. High includes a failed privacy control or missing audit trail without known exposure. Lower priority covers isolated operational defects. Reclassify as evidence changes.
2. **Contain.** Stop affected downloads, pause the affected integration, revoke affected sessions and restrict access. Preserve relevant evidence before destructive actions when safe. Protect unaffected tenants. Use an uncompromised device and administrative identity.
3. **Preserve and assess.** Keep a controlled timeline, evidence hashes, access history and a chain of custody. Determine the earliest exposure, recipients, affected downloads, backup reach, current risk and uncertainty. Privately record what was learned and when.
4. **Notify.** For actual or suspected compromise of merchant data, escalate immediately. The [Shopify API License and Terms of Use, §6.2](https://www.shopify.com/legal/api-terms) require notifying Shopify immediately and no later than 24 hours after awareness. Use Shopify's current specified support channel. Do not wait for a final investigation. Assign the privacy lead to assess and meet separate merchant, customer, contractual and regulatory obligations with qualified advice. Keep notification receipts, update times and an approved contact. Never include secrets.
5. **Recover.** Fix the cause and recheck isolation, revoked credentials, access logs, restored records, pending privacy requests and download controls. Obtain security and service-owner approval before resuming. Monitor for recurrence.
6. **Review.** Record impact, notification decisions, actions, owners, deadlines and verification. Exercise a misdirected workbook, compromised staff session and failed shop redaction with synthetic data. Retain dated exercise evidence and track remediation.
## Credential rotation and exposure check

No particular exposed credential was confirmed by the scoped source and client-asset scan. That result cannot clear historic revisions, operator consoles, terminal history, recordings, CI logs, deployment artifacts or messaging. Have the security lead inventory them under restricted access. Immediately rotate anything ever disclosed outside approved custody, even if the copy was deleted.

1. Freeze access to the affected path. Record identifier, owner, scope and incident times without values. Use an independent trusted administrator with MFA and protected channels. Confirm a tested recovery path and never export a plain secret list.
2. Create a replacement Supabase secret through project API settings. Update server runtime storage, restart, verify an authorized operation and reject an unauthorized one. Revoke the old key. Plan legacy JWT/service-role changes across all dependent clients. Publishable keys are identifiers, not private access grants. Reset any exposed database password in a coordinated window and refresh the Windows vault locally.
3. Rotate a compromised Shopify client secret in the existing app with coordinated OAuth and webhook tests. Revoke affected shop authorizations and obtain fresh read-only grants with owner approval. Verify old credentials stop working. Do not reconnect a merchant as part of a rehearsal.
4. TOKEN_KEY protects existing encrypted shop and privacy records plus session seals. No automatic key migration exists. Stop writes, recover and validate an encrypted archive, and rehearse a reviewed offline re-encryption of each ciphertext with its original context in isolated staging. Reconcile privacy cases. Rotate the runtime key only with migrated records or authorized replacement grants. Expire sessions and re-review prior approvals. Keep historical recovery keys separately under restricted custody until dependent backups expire.
5. Revoke compromised Access sessions, tunnel credentials, CI tokens, operator factors and repository grants. Replace compromised backup passphrases under a separate protected recovery plan. Validate recovery before retiring earlier protected archives. Review access and export history and notify as required.

