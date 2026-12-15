import {
  createHmac,
  timingSafeEqual,
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from "node:crypto";
import { Fields, Order } from "./model";
const env = process.env;
export const readScope = "read_orders";
export const scopeValid = () => env.SHOPIFY_SCOPES?.trim() === readScope;
export class ShopifyAccessError extends Error {}
export const validShop = (s: string) =>
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.myshopify\.com$/.test(s);
export function approvedDomains() {
  // Keep the existing test connection during migration. An explicit empty list denies all.
  const test = "shipflow-test-score.myshopify.com";
  const configured =
    env.SHOPIFY_ALLOWED_SHOPS ??
    (env.SHOPIFY_ALLOWED_SHOP === test ? test : "");
  return [
    ...new Set(
      configured
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(validShop),
    ),
  ];
}
export const allowedShop = (shop: string) =>
  validShop(shop) && approvedDomains().includes(shop);
export function verify(
  raw: string | Buffer,
  sig: string,
  secret: string,
  webhook = false,
) {
  if (
    !secret ||
    !(webhook ? /^[A-Za-z0-9+/]{43}=$/ : /^[0-9a-f]{64}$/i).test(sig)
  )
    return false;
  const actual = createHmac("sha256", secret).update(raw).digest();
  const given = Buffer.from(sig, webhook ? "base64" : "hex");
  return given.length === 32 && timingSafeEqual(actual, given);
}
export function callbackParams(url: string, secret: string) {
  const q = new URL(url).searchParams;
  const shop = q.get("shop") || "",
    sig = q.get("hmac") || "",
    state = q.get("state") || "",
    code = q.get("code") || "";
  if (
    !allowedShop(shop) ||
    !state ||
    !code ||
    new Set(q.keys()).size !== q.size ||
    !/^\d{10}$/.test(q.get("timestamp") || "") ||
    Math.abs(Date.now() / 1000 - Number(q.get("timestamp"))) > 600
  )
    throw Error();
  q.delete("hmac");
  q.sort();
  const message = Array.from(q, ([k, v]) => {
    if (/[&=]/.test(k) || v.includes("&")) throw Error();
    return k + "=" + v;
  }).join("&");
  if (!verify(message, sig, secret)) throw Error();
  return { shop, state, code };
}
export function checkState(
  value: string,
  binding: string,
  shop: string,
  state: string,
) {
  const saved = unseal(value, binding);
  if (
    !state ||
    saved.shop !== shop ||
    saved.state !== state ||
    !Number.isFinite(saved.expires) ||
    saved.expires <= Date.now()
  )
    throw Error();
}
const key = () => Buffer.from(env.TOKEN_KEY!, "base64");
export function seal(value: unknown, context: string) {
  const iv = randomBytes(12),
    c = createCipheriv("aes-256-gcm", key(), iv);
  c.setAAD(Buffer.from(context));
  return Buffer.concat([
    iv,
    c.update(Buffer.from(JSON.stringify(value), "utf8")),
    c.final(),
    c.getAuthTag(),
  ]).toString("base64url");
}
export function unseal(value: string, context: string) {
  const b = Buffer.from(value, "base64url"),
    d = createDecipheriv("aes-256-gcm", key(), b.subarray(0, 12));
  d.setAAD(Buffer.from(context));
  d.setAuthTag(b.subarray(-16));
  return JSON.parse(
    Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString(),
  );
}
export async function token(shop: string, params: Fields) {
  if (
    !allowedShop(shop) ||
    !scopeValid() ||
    !env.SHOPIFY_CLIENT_ID ||
    !env.SHOPIFY_CLIENT_SECRET
  )
    throw Error();
  const res = await fetch("https://" + shop + "/admin/oauth/access_token", {
    method: "POST",
    // Workers supports manual redirects. Never follow credential-bearing requests.
    redirect: "manual",
    cache: "no-store",
    signal: AbortSignal.timeout(30000),
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: new URLSearchParams({
      client_id: env.SHOPIFY_CLIENT_ID,
      client_secret: env.SHOPIFY_CLIENT_SECRET,
      ...params,
    }),
  });
  if (res.status >= 300 && res.status < 400) throw Error("Unexpected redirect");
  const t = await res.json();
  if (
    !res.ok ||
    !t.access_token ||
    !t.refresh_token ||
    !Number.isFinite(Number(t.expires_in)) ||
    Number(t.expires_in) <= 0 ||
    t.scope !== readScope
  )
    throw Error();
  return {
    access_token: t.access_token,
    refresh_token: t.refresh_token,
    scope: t.scope,
    expires: Date.now() + t.expires_in * 1000,
  };
}
// Only idempotent GraphQL queries use this path. Never retry an OAuth exchange.
async function query(url: string, init: RequestInit) {
  for (let attempt = 0; ; attempt++) {
    let wait = 350 * 2 ** attempt;
    try {
      const res = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(15000),
      });
      if (res.status >= 300 && res.status < 400)
        throw Error("Unexpected redirect");
      const transient = [429, 502, 503, 504].includes(res.status);
      const json = transient ? null : await res.json();
      if (
        !transient &&
        !json?.errors?.some(
          (e: { extensions?: { code: string } }) =>
            e.extensions?.code === "THROTTLED",
        )
      )
        return { res, json };
      const retry = Number(res.headers?.get("retry-after")) * 1000;
      if (retry > 0) wait = retry;
      const cost = json?.extensions?.cost;
      if (cost?.throttleStatus?.restoreRate)
        wait = Math.max(
          wait,
          (1000 *
            (cost.requestedQueryCost -
              cost.throttleStatus.currentlyAvailable)) /
            cost.throttleStatus.restoreRate,
        );
    } catch (err) {
      if (!(err instanceof TypeError || err instanceof DOMException)) throw err;
    }
    if (attempt >= 2 || wait > 5000) throw Error("Query unavailable");
    await new Promise((resolve) =>
      setTimeout(resolve, wait + Math.random() * 75),
    );
  }
}
export async function orders(
  shop: string,
  access: string,
  selected?: string[],
  includeEmail = true,
) {
  if (!allowedShop(shop) || !scopeValid() || !access) throw Error();
  if (
    selected &&
    (!selected.length ||
      selected.length > 1000 ||
      selected.some((x) => !/^gid:\/\/shopify\/Order\/\d+$/.test(x)))
  )
    throw Error();
  const fields =
    "id name " +
    (includeEmail ? "email " : "") +
    "createdAt cancelledAt displayFinancialStatus displayFulfillmentStatus requiresShipping shippingAddress{name phone address1 address2 city provinceCode zip countryCodeV2}";
  let start = 0;
  const out: Order[] = [];
  let after: string | null = null;
  const cursors = new Set<string>();
  do {
    const { res, json } = await query(
      "https://" + shop + "/admin/api/2026-10/graphql.json",
      {
        method: "POST",
        cache: "no-store",

        redirect: "manual",
        headers: {
          "X-Shopify-Access-Token": access,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(
          selected
            ? {
                query:
                  "query SelectedOrders($ids:[ID!]!){nodes(ids:$ids){... on Order {" +
                  fields +
                  "}}}",
                variables: { ids: selected.slice(start, start + 100) },
              }
            : {
                query:
                  "query Orders($after:String){orders(first:100,after:$after,sortKey:CREATED_AT,reverse:true){pageInfo{hasNextPage endCursor} nodes{" +
                  fields +
                  "}}}",
                variables: { after },
              },
        ),
      },
    );

    if (
      res.status === 403 ||
      json.errors?.some(
        (err: { extensions?: { code?: string }; message?: string }) =>
          err.extensions?.code === "ACCESS_DENIED" ||
          /protected customer data|access denied/i.test(err.message || ""),
      )
    )
      throw new ShopifyAccessError();
    if (!res.ok || json.errors?.length) throw Error();
    const page = selected ? json.data : json.data.orders;
    if (!selected && page.pageInfo?.hasNextPage) {
      if (!page.pageInfo.endCursor || cursors.has(page.pageInfo.endCursor))
        throw Error("Invalid page");
      cursors.add(page.pageInfo.endCursor);
    }
    for (const n of page.nodes) {
      if (!n?.id || !n.name || (selected && !selected.includes(n.id)))
        throw Error();
      const a = n.shippingAddress ?? {};
      const title = (x: string) =>
        x ? x[0] + x.slice(1).toLowerCase().replaceAll("_", " ") : "Unknown";
      out.push({
        id: n.id,
        number: n.name,
        date: n.createdAt.slice(0, 10),
        cancelled: !!n.cancelledAt,
        customer: a.name ?? "",
        email: n.email?.trim() ?? "",
        phone: a.phone?.trim() ?? "",
        address: a.address1 ?? "",
        line2: a.address2 ?? "",
        city: a.city ?? "",
        province: a.provinceCode ?? "",
        postal: a.zip ?? "",
        country: a.countryCodeV2 ?? "",
        payment: title(n.displayFinancialStatus),
        fulfillment: title(n.displayFulfillmentStatus),
        exception: !n.requiresShipping,
      });
    }
    start += 100;
    after = page.pageInfo?.hasNextPage ? page.pageInfo.endCursor : null;
  } while (selected ? start < selected.length : after && out.length < 1000);
  return [...new Map(out.map((o) => [o.id, o])).values()];
}
