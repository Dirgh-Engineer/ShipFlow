import { classify } from "./address";
import type { StaffState } from "./authz";
export type Fields = Record<string, string>;
export type Order = {
  id: string;
  number: string;
  date: string;
  customer: string;
  email?: string;
  phone?: string;
  contactIssue?: string;
  phoneIssue?: string;
  address: string;
  line2: string;
  line3?: string;
  station?: string;
  shop?: string;
  reviewToken?: string;
  approvedFor?: string;
  reviewDecision?: string;
  city: string;
  province: string;
  postal: string;
  country: string;
  payment: string;
  fulfillment: string;
  cancelled: boolean;
  exception?: boolean;
};
export const sender = [
  "Company",
  "Contact",
  "Phone",
  "Email",
  "Address",
  "Line 2",
  "City",
  "Province",
  "Postal",
  "Country",
];
export const pack = [
  "Name",
  "Weight",
  "Weight unit",
  "Length",
  "Width",
  "Height",
  "Dimension unit",
  "Description",
  "Number of packages",
  "PO boxes",
];
export const columns = [
  "number",
  "customer",
  "address",
  "line2",
  "city",
  "province",
  "postal",
  "country",
  "email",
  "phone",
  ...sender.map((x) => "Sender " + x),
  ...pack.slice(0, -1),
];
export type Template = {
  name: string;
  map: string[];
  headers: string[];
  data?: string;
  fixed?: string[];
  needsEmail?: boolean;
  warnings?: string[];
  master?: boolean;
};
export type Batch = {
  id: string;
  shop: string;
  by: string;
  time: string;
  orders: { id: string; number: string }[];
  template: string;
  result: string;
  parent?: string;
  packageName?: string;
  senderName?: string;
  files?: number;
  reason?: string;
};
export type Defaults = { index: number; sender: number; template: number };
export type AddressReview = {
  hash: string;
  decision: "approve" | "hold";
  by: string;
  time: string;
  explanation: string;
  profile: string;
  code: string;
};
export type State = StaffState & {
  reviews?: Record<string, Record<string, AddressReview>>;
  defaults?: Record<string, Defaults>;
  retired?: Record<string, string[]>;
  stores: Fields;
  senders: Fields[];
  packages: Fields[];
  templates: Template[];
  history: Batch[];
  members: Fields;
  identities: Fields;
  audit: string[];
};
export const admin = (role: string) =>
  ["Owner", "Administrator"].includes(role);
export const ship = (role: string) =>
  admin(role) || role === "Shipping employee";
export function initial(demo: boolean): State {
  return {
    stores: demo ? { "smoke2snack.myshopify.com": "" } : {},
    members: {},
    identities: {},
    audit: [],
    history: [],
    templates: [
      { name: "Demo shipping sheet", headers: columns, map: columns },
    ],
    packages: demo
      ? [
          Object.fromEntries(
            pack.map((k, i) => [
              k,
              [
                "Smoke2Snack",
                "10",
                "lb",
                "14",
                "14",
                "14",
                "in",
                "Pops and Candies",
                "1",
                "No",
              ][i],
            ]),
          ),
        ]
      : [],
    senders: demo
      ? [
          Object.fromEntries(
            sender.map((k, i) => [
              k,
              [
                "Smoke2Snack",
                "Sam Lee",
                "6045550100",
                "sam@example.com",
                "123 Demo Street",
                "",
                "Vancouver",
                "BC",
                "V6B 1A1",
                "Canada",
              ][i],
            ]),
          ),
        ]
      : [],
  };
}
export function fixtures(): Order[] {
  return Array.from({ length: 100 }, (_, i) => {
    const po = i % 20 === 4;
    return {
      id: "demo-" + i,
      number: "#" + (1100 - i),
      email: "order" + i + "@example.com",
      phone: "+160455501" + String(i).padStart(2, "0"),
      date: new Date(Date.now() - Math.floor(i / 5) * 86400000)
        .toISOString()
        .slice(0, 10),
      customer: [
        "Olivia Bennett",
        "Ethan Brooks",
        "Sophia Chen",
        "Liam Carter",
        "Ava Thompson",
        "Noah Wilson",
        "Mia Patel",
        "Lucas Martin",
        "Ella Davis",
        "James Taylor",
        "Amelia Park",
      ][i % 11],
      address: po
        ? ["PO Box", "P.O. Box", "Post Office Box", "P O Box", "Postal Box"][
            Math.floor(i / 20)
          ] + " 245"
        : 128 +
          i * 29 +
          " " +
          [
            "Maple Street",
            "Oak Avenue",
            "Cedar Road",
            "Pine Street",
            "Lake Drive",
            "King Street",
            "Birch Lane",
          ][i % 7],
      line2: "",
      city: ["Toronto", "Vancouver", "Calgary", "Ottawa", "Montreal"][i % 5],
      province: ["ON", "BC", "AB", "ON", "QC"][i % 5],
      postal: ["M5V 2T6", "V6B 1A1", "T2P 1J9", "K1A 0B1", "H2Y 1C6"][i % 5],
      country: "Canada",
      payment: i % 9 === 7 ? "Pending" : "Paid",
      fulfillment: "Unfulfilled",
      cancelled: false,
    };
  });
}
export function contactIssue(o: Order, needsEmail = true) {
  if (!needsEmail && o.phoneIssue !== undefined) return o.phoneIssue;
  if (o.contactIssue !== undefined) return o.contactIssue;
  const email = o.email?.trim() || "",
    phone = o.phone?.trim() || "";
  const digits = phone.replace(/\D/g, "");
  const invalid = [];
  if (
    needsEmail &&
    (email.length > 254 ||
      !/^[^\s@=+\-][^\s@]*@[^\s@.]+(?:\.[^\s@.]+)+$/.test(email) ||
      email.includes(".."))
  )
    invalid.push("email");
  if (
    !/^\+?[0-9(][0-9 ().-]*\d$/.test(phone) ||
    digits.length < 7 ||
    digits.length > 15 ||
    /^(\d)\1+$/.test(digits)
  )
    invalid.push("recipient phone");
  return invalid.length ? "Check " + invalid.join(" and ") : "";
}
export function validMapping(map: string[]) {
  return (
    map.filter((k) => k === "email").length <= 1 &&
    ["number", "phone"].every((k) => map.filter((x) => x === k).length === 1)
  );
}
export function status(o: Order, p?: Fields, used = false, needsEmail = true) {
  const delivery = classify(o, p?.["PO boxes"] === "Yes");
  const po = delivery.classification === "CONFIRMED_PO_BOX";
  const held =
    delivery.requiresReview && (!p || o.approvedFor !== profileKey(p));
  const reason = o.cancelled
    ? "Cancelled"
    : o.fulfillment === "Fulfilled"
      ? "Fulfilled"
      : po && p?.["PO boxes"] !== "Yes"
        ? "PO Box"
        : held
          ? delivery.classification === "SUSPECTED_PO_BOX"
            ? "Check suspected PO Box"
            : "Check special delivery"
          : !p || o.exception
            ? "Check package"
            : o.fulfillment !== "Unfulfilled"
              ? "Check fulfillment"
              : [
                    o.customer,
                    o.address,
                    o.city,
                    o.province,
                    o.postal,
                    o.country,
                  ].some(
                    (x) =>
                      !x?.trim() ||
                      /^(unknown|n\/a|tbd|[-?]+)$/i.test(x.trim()),
                  ) ||
                  o.address.includes("?") ||
                  (/^(canada|ca)$/i.test(o.country) &&
                    !/^[a-z]\d[a-z][ -]?\d[a-z]\d$/i.test(o.postal)) ||
                  (/^(us|usa|united states)$/i.test(o.country) &&
                    !/^\d{5}(-\d{4})?$/.test(o.postal)) ||
                  (!po && !/[\p{L}]/u.test(o.address))
                ? "Check address"
                : used
                  ? "Already exported"
                  : contactIssue(o, needsEmail);
  return {
    po,
    delivery,
    held,
    reason,
    label: reason.startsWith("Check")
      ? "Review"
      : reason
        ? "Excluded"
        : "Eligible",
  };
}
export const profileKey = (p: Fields) =>
  JSON.stringify(pack.map((k) => p[k] ?? ""));
export const scopedId = (shop: string, id: string) => shop + "|" + id;
const pacific = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Vancouver",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
export function businessDay(utc: string) {
  return pacific.format(new Date(utc));
}
export function badge(reason: string) {
  return (
    (
      {
        "PO Box": "Confirmed PO Box",
        "Check suspected PO Box": "Suspected PO Box",
        "Check special delivery": "Special Delivery",
        "Check address": "Missing Information",
        "Already exported": "Already Exported",
      } as Fields
    )[reason] ??
    (reason.startsWith("Check") ? "Needs Review" : reason || "Eligible")
  );
}
