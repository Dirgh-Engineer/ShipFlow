# Carrier workbook and store defaults

## Configure the development store

1. Sign in as the workspace Owner or Administrator. Under **Excel templates**, choose the original unmodified website order 11_19.xlsx or the locally prepared website order 11_19.blank.xlsx. Use a trusted computer. The exact original is identified by SHA-256 and sanitized in the browser before upload. No historical shipment cells or unused shared strings are included in the blank copy. The sheet name and every header, including a name-like first header and trailing space in column AE, remain as supplied. Check the name-like header with the carrier before sharing. Do not upload a populated workbook of another version.
2. Name the template and review the proposed fields. The reference in AE uses the Shopify order name unchanged including any prefix. N uses the recipient phone from shippingAddress. L uses the sender email. There is no recipient email in this layout. Order email is requested on selected-order export only when mapped. The list may request it to evaluate other available templates.
3. Leave unknown columns skipped. Select **Fixed Value** for a confirmed constant that is identical for every row. This text is saved in the workspace. Never put secrets or customer data there. The app does not infer a shipping service, country of manufacture, invoice flags, customs value, commodity quantity or other declarations. Confirm the carrier's actual requirements before shipping. If a value varies by shipment, split the batch or complete it securely outside ShipFlow. Use **Edit mappings** to change an existing custom template in place.
4. Under **Sender profiles**, verify the actual sender. Under **Package settings**, create or edit the correct profile. The optional fill button sets one package, 10 lb, 14 × 14 × 14 in, Pops and Candies and no PO Box support. Change values to match the shipment before saving. Existing profiles without package count must be reviewed and saved before use with the master. This workbook has no dimension-unit column. ShipFlow requires inches for it. Use one consistent package profile per batch.
5. Under **Connected stores**, choose the template, sender and package for each store and save defaults. Refresh to verify. Owners and administrators may override the template at export. Shipping employees cannot use the demo sheet when a custom default is assigned. No profile is created on the hosted tenant by installation.
6. Select eligible orders and open export preview. Review the store, template, profiles, selected count, exclusions in the current filtered results, skipped fields and exceptions. Cancel to reconsider. Confirm only if the file is intended. An export records the batch and prevents ordinary repeat export. It never calls a Shopify fulfillment mutation. Keep the downloaded file private and remove it when no longer needed.

## Format and scope

The master keeps the 39 columns A–AM and 851 formatted rows including the header. Each file fits 850 shipments. The app splits larger selections into numbered parts. The combined view uses each store’s saved profiles and creates separate store batches. Multiple files arrive as a ZIP. Check every part before carrier submission. The retrieval window is at most 1,000 recent orders per store, subject to Shopify access. Do not re-save the blank master with Excel before upload because that changes its fingerprint. Ordinary blank single-sheet templates remain supported. To regenerate the local blank from the exact original when the blank is absent, run the following in the project directory.

```powershell
node scripts/blank-master.mjs "$env:USERPROFILE\Downloads\website order 11_19.xlsx"
```

Store preferences are scoped by organization and store in the existing protected organization snapshot. They reference append-only template and profile slots. Editing a slot updates all stores using it. Disconnect and uninstall remove the assignment. Defaults use the existing schema. Independent authentication and webhook SQL is required for cloud operation. A future delete or reorder feature must migrate these references.

## Conflict handling and verification

The database revision still guards every write. The UI version represents non-audit content. Audit-only races retry against the latest revision and preserve both access events. Changes to authorization, stores, exports or settings stop the save for a refresh. Actual database errors report a sanitized error code. Never blindly retry an export after an interrupted response. Check history first.

Run npm.cmd run check, npm.cmd run lint and npm.cmd test. With the local ShipFlow UI on port 3000, run npx.cmd playwright test. Browser tests interpose a loopback synthetic API. The private workbook comparison needs both the blank and original in their documented locations and skips when unavailable. Tests use fictional order inputs. Hosted writes and real-carrier acceptance are separate owner decisions.
