# ShipFlow owner and administrator guide

This is an operations guide for the private shipping workspace. It is not evidence that a particular provider account, employee mailbox, backup or deployment has been verified.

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

1. Confirm the original Owner is bound to the intended organization. Keep the results private.

   ```sql
   select o.id as organization_id, m.user_id,
          u.email_confirmed_at is not null as verified,
          (o.state->'identities'->>m.email)=u.id::text as bound_identity
   from public.organizations o
   join public.memberships m on m.org=o.id and m.user_id=o.id
   join auth.users u on m.user_id=u.id and lower(u.email)=m.email
   where m.role='Owner' and u.deleted_at is null;
   ```

   Stop on a missing or mismatched result. Never re-create an Owner as a workaround.
2. Follow [the password-only rollout](PASSWORD-ROLLOUT.md) before inviting staff. Verify the existing Owner can sign in and recover a password.

## Employee access

1. In Employee management enter the employee's name and email. Select a role and check their connected stores. Only the Owner can appoint an Administrator. Administrators see all stores.
2. Generate the invitation and copy the private link before clicking Done. Confirm the recipient's identity and send the link directly in a private message. Anyone who obtains it can claim the account until activation or expiry.
3. Pending invitations grant no membership. Revoke a mistaken invitation immediately. Regeneration invalidates the previous link. Each link is single-use and valid for up to one hour. The employee opens it, sets a password and signs in with their invited email.
4. Review the status, acceptance time and assignments in Employee management. To assign a previously verified account, verify the person's identity independently first.
5. Revoke sessions to force a new sign-in. Deactivate to remove access until reactivated. Role or assignment changes invalidate earlier ShipFlow sessions. Review in-progress exports and downloaded files separately.
6. For a forgotten password, request an email link and open it on the same device and browser. A password change ends existing sessions. Review failed sign-ins and unexpected staff changes.

## Shipping administration

Verify store-specific sender, package, template and mapping under [carrier setup](CARRIER-EXPORT.md). Review shared profile changes across stores. Use the combined view only after every participating store has defaults. Employee selections are locked to assigned defaults.

Open Shipping Orders, filter for suspected boxes or special delivery and choose **Review address**. Check the current store, shipping lines and profile with the approved carrier. Choose hold unless compatibility is established. Record the basis in at least eight characters without including any personal details. The owner or administrator identity, decision, classification and time are recorded. Check Audit Logs. A changed shipping destination or package invalidates the approval. Review again after expiry. Unsupported confirmed boxes cannot be approved.

In Export History filter by store, employee, result, Vancouver day or reference. Expand the business day. History counts exported rows including repeated files. Dashboard original shipments remove that double counting. Neither establishes carrier acceptance. Check the carrier and shipping desk for prior submission. Choose Review re-export for the exact batch. Select regeneration for file replacement or repeat only when another shipment is authorized. Give a meaningful reason without personal details. Verify the current addresses and defaults before confirming. Check the source batch ID and outcome afterward. Unavailable or now-ineligible orders block the batch. Never force a repeat by editing database history.

