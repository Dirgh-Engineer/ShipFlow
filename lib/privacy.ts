import {
  admin,
  ship,
  type Fields,
  type State,
  type Order,
  contactIssue,
} from "./model";
import { createHash } from "node:crypto";

export function marker(org: string, shop: string, gid: string) {
  return createHash("sha256").update([org, shop, gid].join("|")).digest("hex");
}
export function retiredIds(s: State, org: string, shop: string, ids: string[]) {
  const keys = new Set(s.retired?.[shop] ?? []);
  return ids.filter((gid) => keys.has(marker(org, shop, gid)));
}
export function forReview(o: Order) {
  const row = {
    ...o,
    contactIssue: contactIssue(o),
    phoneIssue: contactIssue(o, false),
  };
  delete row.email;
  delete row.phone;
  return row;
}

export const passwordHint =
  "Use at least 15 characters with uppercase and lowercase letters, a number and a symbol. Avoid common passwords.";
export function strongPassword(value: string) {
  return (
    value.trim().length >= 15 &&
    value.length <= 128 &&
    /\p{Lu}/u.test(value) &&
    /\p{Ll}/u.test(value) &&
    /\p{N}/u.test(value) &&
    /[^\p{L}\p{N}\s]/u.test(value) &&
    !/(password|passw0rd|qwerty|letmein|12345678|shipflow)/i.test(value)
  );
}
export function secureOrigin(origin: string) {
  const url = new URL(origin);
  return (
    url.origin === origin &&
    (url.protocol === "https:" ||
      (url.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))
  );
}
export function expireSnapshot(s: State, org: string, now = Date.now()) {
  const day = 86400000;
  const count = s.history.length + s.audit.length;
  const groups = new Map<string, Set<string>>();
  s.history = s.history.filter((b) => {
    if (!(Date.parse(b.time) < now - 90 * day)) return true;
    const keys = groups.get(b.shop) ?? new Set(s.retired?.[b.shop] ?? []);
    for (const o of b.orders) keys.add(marker(org, b.shop, o.id));
    groups.set(b.shop, keys);
    return false;
  });
  for (const [shop, keys] of groups) (s.retired ??= {})[shop] = [...keys];
  s.audit = s.audit.filter(
    (event) => !(Date.parse(event.split(" ")[0]) < now - 180 * day),
  );
  let changed = false;
  for (const group of Object.values(s.reviews ?? {}))
    for (const [key, r] of Object.entries(group)) {
      if (!(Date.parse(r.time) >= now - 30 * day)) {
        delete group[key];
        changed = true;
      }
    }
  return changed || count !== s.history.length + s.audit.length;
}

export function workspaceData(
  s: State,
  role: string,
  shop: string,
  page: string,
  org: string,
  rows: Order[],
) {
  const manager = admin(role);
  const shipping = ship(role);
  const operational = ["orders", "dashboard", "history"].includes(page);
  const batches = s.history.filter((b) => shop === "*" || b.shop === shop);
  const history =
    shipping && page === "history"
      ? batches.map((b) => ({
          ...b,
          reason: manager ? b.reason : undefined,
          by: manager ? b.by : "Staff",
        }))
      : [];
  return {
    history,
    exportedIds:
      shipping && operational && page !== "history"
        ? Array.from(
            new Set([
              ...batches.flatMap((b) => b.orders.map((o) => o.id)),
              ...retiredIds(
                s,
                org,
                shop,
                rows.map((o) => o.id),
              ),
            ]),
          )
        : [],
    exportCount: batches.length,
    defaults:
      manager || (shipping && shop === "*")
        ? s.defaults
        : shipping && s.defaults?.[shop]
          ? { [shop]: s.defaults[shop] }
          : {},
    packages: s.packages.map((p, i) =>
      manager || Object.values(s.defaults ?? {}).some((d) => d.index === i)
        ? p
        : ({} as Fields),
    ),
    senders:
      manager && page === "senders"
        ? s.senders
        : shipping && (operational || page === "stores")
          ? s.senders.map((x, i) => ({
              Company:
                manager ||
                !s.defaults ||
                Object.values(s.defaults).some((d) => d.sender === i)
                  ? x.Company
                  : "",
            }))
          : [],
    templates: s.templates.map(
      ({ name, map, headers, fixed, master }, slot) => {
        if (
          !manager &&
          !Object.values(s.defaults ?? {}).some((d) => d.template === slot)
        )
          return {
            name: "",
            map: [],
            headers: [],
            warnings: [],
            needsEmail: false,
          };
        return {
          needsEmail: map.includes("email"),
          master,
          warnings: master
            ? headers.filter((_, i) => !map[i] && ![0, 16].includes(i))
            : [],
          fixed: manager && page === "templates" ? fixed : undefined,
          name,
          map: manager && page === "templates" ? map : [],
          headers: manager && page === "templates" ? headers : [],
        };
      },
    ),
    members: role === "Owner" && page === "employees" ? s.members : {},
    audit: manager && ["account", "audit"].includes(page) ? s.audit : [],
  };
}
type Signal =
  | "auth.failed"
  | "access.denied"
  | "oauth.rejected"
  | "webhook.rejected"
  | "webhook.failed"
  | "export.failed"
  | "request.limited"
  | "api.failed"
  | "privacy.request"
  | "export.bulk";
export function securityEvent(event: Signal) {
  // No request objects, exception text, URLs, order data, IPs or credentials.
  console.warn(
    JSON.stringify({
      source: "shipflow.security",
      event,
      time: new Date().toISOString(),
    }),
  );
}
