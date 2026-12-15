# ShipFlow owner and administrator guide

This is an operations guide for the private shipping workspace. It is not evidence that a particular provider account, employee mailbox, authenticator, backup or deployment has been verified.

## Access model

| Capability | Owner | Administrator | Employee |
|---|---|---|---|
| Workspace access | All connected stores | All connected stores | Explicitly assigned stores |
| Review and export eligible shipments | Yes | Yes | Yes |
| Approve suspected boxes or special delivery | Yes | Yes | No |
| Change profiles, mappings and store export defaults | Yes | Yes | No |
| Confirm historical repeats with reason | Yes | Yes | No |
| Operational audit | Yes | Yes | No |
| Invite and manage employees, assign stores and connect or disconnect shops | Yes | Yes | No |
| Manage Administrators and security settings | Yes | No | No |

The stored Employee role is Shipping employee. A legacy Viewer or other staff record without an active assignment cannot sign in. Preserve the original workspace Owner. There is no public sign-up or automatic organization creation. Owner transfer is a separately approved database operation. Never change a role by editing client requests or JWT metadata.

## Secure setup before staff access

1. **Confirm the Owner and recovery path first.** Keep an independent, MFA-protected Supabase operator login. In the correct project verify the existing Owner's confirmed email, matching Supabase Auth user UUID and membership. The workspace UUID equals that Owner's UUID. Never use a service key as an employee credential. In SQL Editor the following read-only check returns identifiers without names or addresses. Match the approved Owner UUID from Auth. Treat identifiers as internal.
   
   ```sql
   select o.id as organization_id, m.user_id,
          u.email_confirmed_at is not null as verified,
          (o.state->'identities'->>m.email)=u.id::text as bound_identity
   from public.organizations o
   join public.memberships m on m.org=o.id and m.user_id=o.id
   join auth.users u on m.user_id=u.id and lower(u.email)=m.email
   where m.role='Owner' and u.deleted_at is null;
   ```

   A missing or mismatched record is a launch blocker. Stop and recover the approved workspace. A fresh install with no Owner requires explicit trusted provisioning of the first organization, membership and verified identity. Do not re-enable the old self-registration code. Check the local Owner can receive recovery mail and access the authenticator before changing sign-in configuration.
2. **Check Auth configuration.** Under Supabase Authentication disable public signups and anonymous sign-ins, turn on email confirmation and enable TOTP enrollment and verification. Require 15 or more characters including uppercase, lowercase, a number and a symbol. ShipFlow validates this at login, activation and password reset, rejecting some common fragments. Configure password strength at the provider as well. Test a disposable account against the actual Auth policy. See [Supabase password security](https://supabase.com/docs/guides/auth/password-security) and [authenticator MFA](https://supabase.com/docs/guides/auth/auth-mfa/totp).
3. **Prepare invitation and recovery email.** Add only the required local development and exact production URL paths to the Supabase redirect list. For production use `https://shipflow.smoke2snack.com/register` and `https://shipflow.smoke2snack.com/forgot`. Configure a trusted transactional SMTP service before onboarding staff. [Supabase's default SMTP service](https://supabase.com/docs/guides/auth/auth-smtp) is restricted to project team users and has strict limits. Do not grant employees Supabase project access to obtain email delivery. Verify provider authorization, rate limits, cost and sender records separately. No SMTP account or email dispatch is authorized by this guide.
4. **Use email codes.** In Supabase Authentication → Email Templates replace the Invite User and Reset Password bodies with the appropriate snippets below. Preserve the template variables literally. ShipFlow consumes a numeric email OTP on the indicated page. Do not put the OTP, token hash or password in URL parameters, chat, ticketing tools or logs. Template links point to the app so opening a page does not consume a code. Review [Supabase email templates](https://supabase.com/docs/guides/auth/auth-email-templates), [admin invitations](https://supabase.com/docs/reference/javascript/auth-admin-inviteuserbyemail) and [OTP verification](https://supabase.com/docs/reference/javascript/auth-verifyotp).

   **Invite User**

   ```html
   <p>You have been invited to the private ShipFlow workspace.</p>
   <p>Enter code <strong>{{ .Token }}</strong> on the
   <a href="{{ .RedirectTo }}">invitation activation page</a>.</p>
   <p>Keep this code private. If unexpected, contact your manager.</p>
   ```

   **Reset Password**

   ```html
   <p>Use code <strong>{{ .Token }}</strong> on the
   <a href="{{ .RedirectTo }}">ShipFlow password recovery page</a>.</p>
   <p>Keep this code private. If unexpected, report it to your manager.</p>
   ```

5. **Verify backup and SQL separately.** Follow [backup and recovery](BACKUP-RECOVERY.md). In a staging project with 001 installed, run [003_staff_security.sql](supabase/migrations/003_staff_security.sql) as postgres, in one statement batch. Run [verify_security.sql](supabase/verify_security.sql). Expect eight PASS results including two membership policies after 003. If 003 was never installed, the legacy 001 check also passes with one membership policy. Confirm installation separately below. The migration adds two server RPCs and a protected helper, plus a restrictive AAL2 policy. It does not run or schedule retention. 002 is independent and must stay on hold until the backup gate is satisfied.

   ```sql
   select r, has_function_privilege(r,'public.shipflow_session(uuid,uuid)','execute') as can_check,
             has_function_privilege(r,'public.shipflow_burst(text)','execute') as can_rate_limit
   from unnest(array['anon','authenticated','service_role']) r;
   ```

   Only service_role should show true. The checker reads account and session fields in the managed Auth schema. Verify compatibility against the exact project before deploying. Test synthetic users in staging. Keep the existing permissions in place if a client rollout needs rollback. Never resolve an RPC failure by granting the client role access.
6. **Configure the approved organization.** Set the server-only `SHIPFLOW_ORG_ID` to the verified workspace UUID. This is mandatory over HTTPS. Set it locally too when multiple old test workspaces exist. Retain the existing valid TOKEN_KEY in protected server storage and keep a recoverable independent copy. The same infrastructure uses it for isolated, context-bound session seals and Shopify encryption. Changing it invalidates browser seals and can make existing credentials unreadable. Follow the rotation procedure.
7. **Require both access layers.** Set Cloudflare Access to permit only the Owner's approved work email first. Verify denied and alternate-host requests, exact Access email binding, TOTP, valid sessions and credential recovery in staging. The trusted Access identity and Supabase work email must match. No custom request header can replace an Access credential. See [deployment instructions](DEPLOYMENT.md). Never bypass Access to verify an employee sign-in. The local loopback test uses mandatory MFA without the HTTPS-only Access requirement. It does not require 003 for ordinary local sign-in.
8. **First Owner login.** Old cookies cannot satisfy the new session guard. Open a private browser window. Sign in at /login with the existing verified Owner email and strong password. If the old password is weaker, complete the /forgot email and authenticator flow first. Scan the initial private enrollment image with a trusted authenticator on a separate device and enter the six-digit code. No authenticated application session is issued until verification succeeds. Do not share the QR image, store screenshots or paste setup keys into support tools. Test logout and fresh login before authorizing staff.

## Invite, update and revoke

1. Verify identity and job role out of band. Approve the exact work email in Access. Check which stores are needed. An Administrator can see every connected store including ones connected later.
2. In **Employee management**, enter the name and email, select a role and check one or more stores for an Employee. Confirm the invitation. Only the Owner may choose Administrator. Administrators can manage Shipping employees only, including inactive and pending accounts. Neither role can change its own permissions. Require fresh MFA for changes. The app asks Supabase to email an invitation. A pending invitation alone has no membership grant. The recipient follows /register, verifies their invite code, sets a strong password and must complete authenticator enrollment. The service checks the exact pending UID and email against the workspace before activation. A pending invitation may be resent where the email provider permits it.
3. For an existing confirmed account use **Authorize verified account** only after independently confirming the employee's identity and account ownership. This is also how to review pre-upgrade unassigned accounts. The database checks the confirmed identity. An invitation interrupted after email verification may need this step. Invitations and workspace updates are not one distributed transaction. If either step fails, review the pending account before retrying. Never give a user administrative access as a workaround.
4. Review creation date and last primary sign-in in Vancouver time. The provider timestamp is not proof of successful MFA. Saving a role or store change invalidates earlier ShipFlow sessions. An authenticated request rechecks the membership, active state, revocation cutoff, workspace and store scope. A request already in progress might have transferred data. Investigate any downloads initiated immediately before offboarding.
5. **Revoke sessions** invalidates prior ShipFlow sessions for the workspace and requires a fresh sign-in. **Deactivate** also removes active membership. For urgent offboarding revoke the Cloudflare Access session and remove the allowlist grant, deactivate the employee, terminate provider sessions, check devices and review recent exports. The app does not delete a person's Supabase identity or automatically disable an external identity-provider account. Retain only authorized employment and audit records.
6. **Reactivate** only after re-verifying the same UID, employee identity, role and assignments. A previously revoked session remains invalid. If a person lost an MFA device, first suspend access and verify identity through a separate trusted process. A privileged Supabase operator can review the factor and recovery options through the provider. Remove a lost factor only after authorization and audit that intervention. Restore access under supervision, complete a fresh enrollment and verify the old factor and sessions no longer grant access.
7. The password reset flow requires the recovery email OTP and an authenticator challenge before changing the password. A user without a verified TOTP must first enroll one. Password changes request global Supabase sign-out. The app's current server-side check uses the session ID per [Supabase session guidance](https://supabase.com/docs/guides/auth/sessions). A failed provider revocation requires operator confirmation.

## Session and monitoring checks

The password or email OTP step grants a five-minute pending challenge. The application requires a verified TOTP, AAL2, an encrypted browser seal bound to the user, session ID, email and factor, plus a current membership. Sessions have a fixed maximum of 30 days from sign-in. Remember me is opt-in and uses persistent HttpOnly cookies. Without it authentication cookies are browser-session cookies. Browser session restore can retain those, so always sign out on shared computers. Returning to the homepage or login page validates the server session before resuming. Supabase refreshes expired access tokens on demand. A refresh never resets the original sign-in time, the revocation cutoff or the MFA verification time. Password changes, staff management, store connections and disconnections, profile and template changes, defaults, address decisions and historical exports require TOTP verified in the past five minutes. Complete Shopify authorization within this window or restart the connection. Existing Shopify grants have an independent lifecycle. Managed HTTPS sessions additionally require an active provider session and matching edge identity on protected requests. Local development lacks that extra hosted session RPC check. HTTPS deployment adds eight attempts per minute per authentication or organization/employee export bucket in addition to the general request limiter. The local fallback uses the preexisting database rate limit.

Treat Cloudflare Access logs, MFA failures, changes to staff assignments and bulk or repeated exports as security events. Keep credentials, recovery codes and shipping details out of logs. Follow [incident response](SECURITY-OPERATIONS.md). Rehearse with a synthetic Owner, Administrator and Employee before production. Verify SMTP, the actual hosted RPCs, an invite, an unsuccessful code, successful login, denied direct APIs, active session revocation, an old session after reactivation and password recovery. Keep recorded results free of secrets.
## Shipping administration

Verify store-specific sender, package, template and mapping under [carrier setup](CARRIER-EXPORT.md). Review shared profile changes across stores. Use the combined view only after every participating store has defaults. Employee selections are locked to assigned defaults.

Open Shipping Orders, filter for suspected boxes or special delivery and choose **Review address**. Check the current store, shipping lines and profile with the approved carrier. Choose hold unless compatibility is established. Record the basis in at least eight characters without including any personal details. The owner or administrator identity, decision, classification and time are recorded. Check Audit Logs. A changed shipping destination or package invalidates the approval. Review again after expiry. Unsupported confirmed boxes cannot be approved.

In Export History filter by store, employee, result, Vancouver day or reference. Expand the business day. History counts exported rows including repeated files. Dashboard original shipments remove that double counting. Neither establishes carrier acceptance. Check the carrier and shipping desk for prior submission. Choose Review re-export for the exact batch. Select regeneration for file replacement or repeat only when another shipment is authorized. Give a meaningful reason without personal details. Verify the current addresses and defaults before confirming. Check the source batch ID and outcome afterward. Unavailable or now-ineligible orders block the batch. Never force a repeat by editing database history.

