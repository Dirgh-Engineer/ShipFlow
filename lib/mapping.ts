import { columns, type State, type Defaults } from "./model";
const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const aliases: Record<string, string> = {
  ...Object.fromEntries(columns.map((c) => [key(c), c])),
  reference: "number",
  order: "number",
  ordernumber: "number",
  ordername: "number",
  orderreference: "number",
  sendercontactname: "Sender Contact",
  sendercontactnumber: "Sender Phone",
  senderline1: "Sender Address",
  senderline2: "Sender Line 2",
  senderpostcode: "Sender Postal",
  senderstate: "Sender Province",
  senderpostalcode: "Sender Postal",
  recipientcontactname: "customer",
  recipientname: "customer",
  customername: "customer",
  recipientcontactnumber: "phone",
  recipientphone: "phone",
  shippingphone: "phone",
  recipientline1: "address",
  recipientline2: "line2",
  address1: "address",
  address2: "line2",
  recipientaddress: "address",
  recipientpostcode: "postal",
  recipientpostalcode: "postal",
  postalcode: "postal",
  zipcode: "postal",
  recipientcity: "city",
  recipientstate: "province",
  recipientprovince: "province",
  recipientcountry: "country",
  recipientemail: "email",
  contactemail: "email",
  orderemail: "email",
  customeremail: "email",
  packageweight: "Weight",
  weightunits: "Weight unit",
  itemdescription: "Description",
  packagecount: "Number of packages",
};
export function recognize(h: string) {
  return Object.hasOwn(aliases, key(h)) ? aliases[key(h)] : "";
}
export function mappingIssues(
  headers: string[],
  map: string[],
  fixed: string[] = [],
  master = false,
) {
  const issues: string[] = [];
  const required = ["number", "phone"];
  if (map.includes("email")) required.push("email");
  if (master)
    required.push(
      "customer",
      "address",
      "postal",
      "city",
      "province",
      "country",
      "Sender Contact",
      "Sender Phone",
      "Sender Address",
      "Sender Postal",
      "Sender City",
      "Sender Province",
      "Sender Country",
      "Number of packages",
      "Weight",
      "Weight unit",
      "Length",
      "Width",
      "Height",
      "Description",
    );
  for (const k of required) {
    const count = map.filter((x) => x === k).length;
    if (count !== 1)
      issues.push(
        (count ? "Duplicate mapping for " : "Missing mapping for ") + k,
      );
  }
  map.forEach((x, i) => {
    if (x === "fixed" && !fixed[i]?.trim())
      issues.push("Enter a fixed value for " + headers[i]);
    if (master && [13, 30].includes(i) && x !== recognize(headers[i]))
      issues.push("Use " + recognize(headers[i]) + " for " + headers[i]);
  });
  return issues;
}
export function selection(
  s: Pick<State, "defaults">,
  shop: string,
  role: string,
  override: Partial<Defaults> = {},
) {
  const d = s.defaults?.[shop];
  const template = override.template ?? d?.template ?? 0;
  if (role === "Shipping employee" && d?.template && template === 0)
    return null;
  return {
    template,
    index: override.index ?? d?.index ?? 0,
    sender: override.sender ?? d?.sender ?? 0,
  };
}
