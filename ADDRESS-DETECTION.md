# Shipping address screening

**This is local pattern-based screening. It cannot guarantee address validity, carrier acceptance or successful delivery.** A standard classification means the screener found no listed postal indicator. Confirm address completeness, required unit numbers, postal codes and the actual carrier service separately. Do not send customer addresses to public search tools, AI services or unapproved verification providers.

## Decision guide

| Classification | Examples of detected patterns | Shipping action |
| --- | --- | --- |
| STANDARD_ADDRESS | A civic destination, including Unit 5, Apt 9 or #456. A rural postal code alone has no effect. | Continue all other order, package, address, contact and duplicate checks. |
| CONFIRMED_PO_BOX | PO BOX, POB with an identifier, POST OFFICE BOX, POST BOX, POSTAL BOX, GPO BOX, CASE POSTALE, contextual CP, or numbered BOX with station information | Block when the selected profile disallows PO Boxes. Neither a previous approval nor a re-export bypasses that rule. A compatible profile still requires all other checks. |
| SUSPECTED_PO_BOX | Numbered BOX, BX, MAIL BOX, MB, PMB, PRIVATE MAILBOX, CALL BOX, CALLER and incomplete mailbox labels | Hold for Owner or Administrator review, even on a PO-capable profile. |
| SPECIAL_DELIVERY_ADDRESS | RR, rural route, HC or site with a box or compartment, General Delivery, Poste restante, GD with station, RPO, postal pickup, lockers, community mailboxes, FlexDelivery, APO, FPO, DPO and selected overseas postal labels | Hold until an Owner or Administrator confirms service compatibility for the selected profile. |

## Research and scope

* [Canada Post Canadian addresses](https://www.canadapost-postescanada.ca/cpc/en/support/articles/addressing-guidelines/canadian-addresses.page) distinguishes civic, postal box, rural route and general delivery destinations. Civic information can coexist with a box on a different line. The [addressing guidelines, pp. 10 and 17–19](https://www.canadapost-postescanada.ca/cpc/doc/en/support/addressing-guidelines.pdf) discuss site, compartment, route and postal station information. ShipFlow treats a rural compartment as a distinct review case. A normal rural street does not become a PO Box by geography alone.
* [Canada Post French addressing guide, pp. 4–6 and 19–20](https://www.canadapost-postescanada.ca/scp/doc/fr/soutien/directives-dadressage.pdf) covers case postale and station information. The CP abbreviation is handled as a contextual customer-entry convention. The code looks for a Canadian, French or Monaco destination, a Canadian province when country is absent, or limited French cues when country is missing. In other countries CP can represent other concepts, such as a postal code.
* [USPS Publication 28](https://pe.usps.com/cpim/ftp/pubs/pub28/pub28.pdf) covers military and diplomatic mail (§§238–239), rural routes (§24), highway contract routes (§25), post office boxes (§28) and private mailbox delivery (§285). RR plus BOX describes a route delivery format. PMB identifies a private mailbox context. A bare number sign beside a street can also identify a unit, so it is insufficient evidence of a mailbox. [USPS military mail guidance](https://www.usps.com/ship/apo-fpo-dpo.htm) also informs the military review rule.
* [Canada Post Address Accuracy requirements](https://www.canadapost-postescanada.ca/cpc/en/support/kb/business/address-accuracy/how-to-meet-address-accuracy-requirements.page) concern completeness and address-specific postal code accuracy. This app does not query the postal database, issue an accuracy statement or certify mailings. The customer-entered spellings above and the decision to require carrier review are ShipFlow operational rules. They are not a list of officially accepted abbreviations.

## Matching behavior and limitations

[The classifier](lib/address.ts) processes copies of shipping lines 1–3 and station information when supplied. It uses country, province or state and military city designations for context. Shopify currently exposes address1 and address2 in this integration. A separate third line and postal station are considered only if the calling data source provides them. Billing and postal codes are never used as box evidence.

Matching folds case, Unicode compatibility forms, full-width characters, French accents, invisible formatting, common punctuation and newlines. It recognizes compact, punctuated and split labels, identifiers with a numeric component and optional letters, and number markers such as No., Num, N° and #. Input values are unchanged. Detection returns a class, stable reason code, generic pattern label, explanation, profile restriction and review flag. Pattern labels contain no literal customer match. Never log the full input.

An explicit postal box on any line takes precedence over weaker indications, including a simultaneous civic address. Context distinguishes route and compartment combinations from a generic numbered box. CP and BP have limited geographic rules. Additional review indicators include Apartado, Aptdo, Buzón, Casilla de correo, Postfach, Postbus, Packstation, Casella postale, Caixa postal, private or locked bags and French BP. These are examples, not comprehensive international coverage.

Street examples such as Boxwood Drive, Box Street, Boxing Avenue and Box Elder Avenue pass this screen. A mailbox hidden behind an ordinary street and unit number can pass as well. Unusual scripts, misspellings, ambiguous street names, all-letter box IDs and omitted address components can cause missed matches or extra reviews. Multiple delivery indications produce one primary classification. Inspect the whole destination if in doubt. Do not change a profile to bypass a restriction.

## Administrator review and repeat shipments

1. Inspect only the selected order in the authorized workspace. Verify the carrier, service, package and destination type through approved channels. If service support is uncertain, hold the order.
2. Choose approve or hold and enter at least eight characters explaining the operational decision. Avoid names, addresses, phone numbers, emails and unnecessary customer detail. An example is “Carrier confirmed locker service for this profile.”
3. [Shipping enforcement](lib/shipping.ts) ties the decision to the organization, shop, Shopify order ID, destination fields, classifier reason and profile settings. The review record includes the actor, UTC timestamp, decision, reason and a keyed destination fingerprint. The audit event uses a shortened record identifier. Treat this data as restricted. The 30-day approval validity period does not automatically imply physical deletion of the record.
4. A changed address, changed classification, different profile settings or expired approval requires fresh review. Changing the server signing key also invalidates old approval signatures. Employees cannot authorize a hold release. The backend checks current data again for ordinary exports, regenerated files and repeat shipments. Approval never replaces the other eligibility and duplicate checks.

## Reproduce checks

From the project directory run `node_modules\.bin\vitest.cmd run tests/address.test.ts tests/review.test.ts`. [Classifier cases](tests/address.test.ts) exercise both profile settings, split lines, country context, variants, false positives, privacy and unchanged inputs. [Shipping tests](tests/review.test.ts) cover decisions, invalidation, denied overrides, duplicate checks, administrative repeat authorization and cross-store batch isolation. The 851-order split test uses the locally sanitized blank workbook if available. These tests use fictional order values and make no carrier or Shopify calls.
