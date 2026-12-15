/** Pure local classifier. Never return fragments of customer input as evidence. */
export type AddressClass =
  | "STANDARD_ADDRESS"
  | "CONFIRMED_PO_BOX"
  | "SUSPECTED_PO_BOX"
  | "SPECIAL_DELIVERY_ADDRESS";
export type ShippingAddress = {
  address: string;
  line2?: string;
  line3?: string;
  station?: string;
  city?: string;
  province?: string;
  country?: string;
};
export type AddressResult = {
  classification: AddressClass;
  code: string;
  explanation: string;
  pattern: string;
  restriction:
    "NONE" | "PO_BOX_UNSUPPORTED" | "ADMIN_REVIEW" | "CARRIER_CONFIRMATION";
  requiresReview: boolean;
};

function normalize(value = "") {
  return value
    .normalize("NFKD")
    .replace(/[\p{M}\p{Cf}]/gu, "")
    .toUpperCase()
    .replace(/[\u0660-\u0669\u06f0-\u06f9]/g, (d) =>
      String(d.charCodeAt(0) % 16),
    )
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

// Collapse delimiters first. Labels such as BOX, CP and MB require a digit-bearing ID.
const identifier =
  "(?: ?(?:NUMBER|NUMERO|NUM|NO|N))? ?(?:[A-Z]{0,4}\\d[A-Z0-9]*)";
const withId = (label: string) =>
  new RegExp("\\b(?:" + label + ")" + identifier + "\\b");
const explicit =
  /\b(?:G ?P ?O|P ?O|POST(?: ?OFFICE|AL)?) ?B ?O ?X(?=\b|[A-Z]{0,4}\d)/;
const french = /\bCASE ?POSTALE(?=\b|[A-Z]{0,4}\d)/;
const pob = withId("P ?O ?B(?: ?X)?");
const cp = withId("C ?P");
const bp = withId("B ?P");
const box = withId("BOX");
const ambiguous = withId("BOX|B ?X|MAIL ?BOX|M ?B|CALL ?BOX|CALLER");
const privateBox = withId("PRIVATE ?MAIL ?BOX|P ?M ?B");
const routeBox = withId("COMP(?:ARTMENT)?|BOX|B ?X");
const stationBox = new RegExp(
  "\\bBOX" + identifier + " ?(?:STN|STATION|SUCC(?:URSALE)?)(?:\\b|[A-Z]\\b)",
);
const caProvince =
  /^(?:AB|BC|MB|NB|NL|NS|NT|NU|ON|PE|QC|SK|YT|QUEBEC|ONTARIO|BRITISH COLUMBIA|ALBERTA|MANITOBA|NEW BRUNSWICK|NEWFOUNDLAND AND LABRADOR|NOVA SCOTIA|NORTHWEST TERRITORIES|NUNAVUT|PRINCE EDWARD ISLAND|SASKATCHEWAN|YUKON)$/;
const rural =
  /\b(?:RURAL ?ROUTE|ROUTE ?RURALE|R ?R|RFD|HC|HIGHWAY ?CONTRACT|SITE)(?=\b|[A-Z]?\d)/;
const stationToken =
  /\b(?:STN|STATION|SUCC(?:URSALE)?|R ?P ?O)(?=\b|[A-Z]\b|\d)/;
const military = /\b(?:A ?P ?O|F ?P ?O|D ?P ?O)(?=\b|\d)/;
const governmentArea = /^(?:AA|AE|AP)$/;
const generalDelivery =
  /\b(?:GENERAL ?DELIVERY|POSTE ?RESTANTE|GENERAL ?DEL)\b/;
const collection =
  /\b(?:FLEX ?DELIVERY|FLEXI ?LIVRAISON|PARCEL ?LOCKER|COMMUNITY ?MAIL ?BOX|BOITE ?POSTALE ?COMMUNAUTAIRE|POSTAL ?LOCKER|PACKSTATION|DHL ?PACKSTATION|AMAZON ?LOCKER)(?=\b|\d)/;
const outlet =
  /\b(?:R ?P ?O|RETAIL ?POSTAL ?OUTLET|POSTAL ?OUTLET|POST(?:AL| ?OFFICE)? ?PICK ?UP|POSTE ?DE ?RETRAIT|BUREAU ?DE ?POSTE|PICK ?UP ?AT ?POST ?OFFICE|CANADA ?POST)(?=\b|\d)/;
const international =
  /\b(?:APARTADO(?: ?(?:DE ?CORREOS|POSTAL))?|APTDO|BUZON|CASILLA ?DE ?CORREO|BOITE ?POSTALE|CAIXA ?POSTAL|POSTFACH|POSTBUS|CASELLA ?POSTALE|LOCKED ?BAG|PRIVATE ?BAG)(?=\b|[A-Z]{0,4}\d)/;

function special(
  code: string,
  pattern: string,
  explanation: string,
): AddressResult {
  return {
    classification: "SPECIAL_DELIVERY_ADDRESS",
    code,
    pattern,
    explanation,
    restriction: "CARRIER_CONFIRMATION",
    requiresReview: true,
  };
}
function suspected(
  code: string,
  pattern: string,
  explanation: string,
): AddressResult {
  return {
    classification: "SUSPECTED_PO_BOX",
    code,
    pattern,
    explanation,
    restriction: "ADMIN_REVIEW",
    requiresReview: true,
  };
}

export function classify(
  o: ShippingAddress,
  supportsPO = false,
): AddressResult {
  const region = normalize(o.province),
    country = normalize(o.country);
  const canadian =
    /^(?:CA|CAN|CANADA)$/.test(country) ||
    (!country && caProvince.test(region));
  const frenchCountry = /^(?:FR|FRA|FRANCE|MC|MONACO)$/.test(country);
  const station = normalize(o.station);
  const lines = [o.address, o.line2, o.line3]
    .map((x) => normalize(x))
    .filter(Boolean);
  const text = [...lines, station]
    .filter(Boolean)
    .join(" ")
    // Recover boundaries lost when labels are attached to a preceding number.
    .replace(/(\d)(?=(?:BOX|COMP|SITE|RR|P ?O ?B|STN|PMB|APTDO))/g, "$1 ");
  const confirmed = (code: string, pattern: string): AddressResult => ({
    classification: "CONFIRMED_PO_BOX",
    code,
    pattern,
    explanation: supportsPO
      ? "Postal box detected. This profile accepts PO Boxes."
      : "Postal box detected. This profile does not accept PO Boxes.",
    restriction: supportsPO ? "NONE" : "PO_BOX_UNSUPPORTED",
    requiresReview: false,
  });
  // Explicit postal boxes take priority over otherwise reviewable destinations.
  if (explicit.test(text))
    return confirmed(
      "PO_EXPLICIT",
      "PO BOX / POST OFFICE BOX / POST(AL) BOX / GPO BOX",
    );
  if (french.test(text)) return confirmed("PO_CASE_POSTALE", "CASE POSTALE");
  if (pob.test(text))
    return confirmed("PO_ABBREVIATION", "POB / PO BX + identifier");
  if (
    cp.test(text) &&
    (canadian ||
      frenchCountry ||
      (!country && /\b(?:SUCC(?:URSALE)?|RUE|CHEMIN)\b/.test(text)))
  )
    return confirmed(
      "PO_CANADIAN_CP",
      "CP + identifier in Canadian or French context",
    );

  const us = /^(?:US|U S|USA|U S A|UNITED STATES(?: OF AMERICA)?)$/.test(
    country,
  );
  if (
    military.test(text) ||
    ((us || !country || governmentArea.test(region)) &&
      military.test(normalize(o.city))) ||
    (us &&
      governmentArea.test(region) &&
      /\b(?:PSC|CMR|UNIT|BOX)(?=\b|\d)/.test(text))
  )
    return special(
      "MILITARY_DIPLOMATIC",
      "APO / FPO / DPO or US military unit",
      "Check military or diplomatic delivery arrangements.",
    );
  if (
    rural.test(text) &&
    (routeBox.test(text) || /\b(?:BOX|COMP(?:ARTMENT)?)\b/.test(text))
  )
    return special(
      "ROUTE_COMPARTMENT",
      "Route or site with box or compartment",
      "Check delivery to this rural route or site compartment.",
    );
  if (
    generalDelivery.test(text) ||
    (/\b(?:G ?D|P ?R)\b/.test(text) &&
      (stationToken.test(text) || !!station)) ||
    /\b(?:GD|PR)(?:STN|STATION|SUCC|RPO)/.test(text)
  )
    return special(
      "GENERAL_DELIVERY",
      "GENERAL DELIVERY / POSTE RESTANTE / GD or PR with station",
      "Confirm station pickup with the carrier.",
    );
  if (collection.test(text))
    return special(
      "LOCKER_OR_COLLECTION",
      "FlexDelivery, locker or community mailbox",
      "Confirm carrier access to the pickup point or locker.",
    );
  if (
    !/\b(?:MAIL|CALL) BOX\b/.test(text) &&
    (stationBox.test(text) || (station && box.test(text)))
  )
    return confirmed("PO_STATION", "BOX + identifier + station");
  if (outlet.test(text) || /\bPOST ?OFFICE$/.test(text))
    return special(
      "POSTAL_OUTLET",
      "RPO / postal outlet or pickup",
      "Confirm carrier support for this postal pickup location.",
    );
  if (international.test(text) || (frenchCountry && bp.test(text)))
    return special(
      "INTERNATIONAL_POSTAL",
      "International postal box or mail bag",
      "Confirm the destination country's postal delivery arrangement.",
    );
  if (privateBox.test(text) || /\b(?:PRIVATE ?MAIL ?BOX|P ?M ?B)\b/.test(text))
    return suspected(
      "PRIVATE_MAILBOX",
      "PMB / PRIVATE MAILBOX",
      "A private mailbox may have different carrier restrictions.",
    );
  if (ambiguous.test(text))
    return suspected(
      "AMBIGUOUS_BOX",
      "BOX / BX / MB / MAIL BOX / CALL BOX / CALLER + identifier",
      "A mailbox identifier needs administrator review.",
    );
  if (
    lines.some((line) =>
      /(?:^| )(?:BOX|BX|MAIL ?BOX|CALL ?BOX|P ?O ?B)(?: (?:NO|NUM|NUMBER|N))?$/.test(
        line,
      ),
    )
  )
    return suspected(
      "INCOMPLETE_BOX",
      "Incomplete mailbox label",
      "The postal destination may be incomplete.",
    );
  return {
    classification: "STANDARD_ADDRESS",
    code: "NO_POSTAL_INDICATOR",
    explanation: "No postal box or special delivery pattern detected.",
    pattern: "None",
    restriction: "NONE",
    requiresReview: false,
  };
}
