import { test, expect, vi, afterEach, beforeEach } from "vitest";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import {
  callbackParams,
  checkState,
  orders,
  seal,
  unseal,
  verify,
  token,
  ShopifyAccessError,
} from "../lib/shop";
import { GET } from "../app/api/route";
const shop = "shipflow-test-score.myshopify.com",
  base = "http://localhost:3000",
  state = randomUUID(),
  secret = randomBytes(32).toString("hex"),
  id = randomUUID(),
  binding = randomUUID();
const fake = vi.hoisted(() => ({
  role: "Owner",
  age: 0,
  jar: new Map<string, string>(),
  stores: {} as Record<string, string>,
  save: vi.fn(),
}));
vi.mock("../lib/session", () => ({
  base: "http://localhost:3000",
  demo: false,
  shopifyReady: true,
  context: async () => ({
    id,
    role: fake.role,
    s: { stores: fake.stores },
    save: fake.save,
    guard: { verifiedAt: Date.now() - fake.age },
    oauthBinding: binding,
  }),
  get: (k: string) => fake.jar.get(k) || "",
  cookie: (k: string, v: string) => fake.jar.set(k, v),
  db: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: () => ({ throwOnError: async () => ({ data: null }) }),
        }),
      }),
    }),
  }),
}));
const access = randomUUID(),
  refresh = randomUUID();
const response = {
  access_token: access,
  refresh_token: refresh,
  scope: "read_orders",
  expires_in: 3600,
};
const api = vi.fn();
beforeEach(() => {
  vi.stubEnv("SHOPIFY_ALLOWED_SHOPS", shop);
  vi.stubEnv("SHOPIFY_SCOPES", "read_orders");
  vi.stubEnv("SHOPIFY_CLIENT_ID", randomUUID());
  vi.stubEnv("SHOPIFY_CLIENT_SECRET", secret);
  vi.stubEnv("TOKEN_KEY", randomBytes(32).toString("base64"));
  vi.stubGlobal("fetch", api);
  fake.role = "Owner";
  fake.age = 0;
  fake.jar.clear();
  fake.stores = {};
  api.mockReset();
  fake.save.mockClear();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
function callback(stamp = Math.floor(Date.now() / 1000)) {
  const canonical =
    "code=test-code&host=abc=&shop=" +
    shop +
    "&state=" +
    state +
    "&timestamp=" +
    stamp;
  const sig = createHmac("sha256", secret).update(canonical).digest("hex");
  return (
    base +
    "/api?state=" +
    state +
    "&code=test-code&timestamp=" +
    stamp +
    "&hmac=" +
    sig +
    "&shop=" +
    shop +
    "&host=abc%3D"
  );
}
test("sorted HMAC, timestamp, query duplicates, strict digest and raw webhook bytes", () => {
  const url = callback();
  expect(callbackParams(url, secret).shop).toBe(shop);
  for (const x of [
    url.replace("test-code", "wrong"),
    url + "&state=extra",
    callback(1111111111),
    url.replace(shop, "different.myshopify.com"),
  ])
    expect(() => callbackParams(x, secret)).toThrow();
  const raw = Buffer.from('{"id":1}');
  const sig = createHmac("sha256", secret).update(raw).digest("base64");
  expect(verify(raw, sig, secret, true)).toBe(true);
  expect(verify(raw, sig + "!", secret, true)).toBe(false);
  expect(
    verify(
      raw,
      createHmac("sha256", secret).update(raw).digest("hex") + "ff",
      secret,
    ),
  ).toBe(false);
});
test("foreign session, altered state, hostile shop, expired nonce and tampering fail", async () => {
  const data = { state, shop, expires: Date.now() + 60000 };
  const cookie = seal(data, binding);
  expect(() => checkState(cookie, binding, shop, state)).not.toThrow();
  expect(() => checkState(cookie, binding + "x", shop, state)).toThrow();
  expect(() => checkState(cookie, binding, shop, state + "x")).toThrow();
  expect(() =>
    checkState(cookie, binding, "other.myshopify.com", state),
  ).toThrow();
  const tampered = Buffer.from(cookie, "base64url");
  tampered[15] ^= 1;
  expect(() => unseal(tampered.toString("base64url"), binding)).toThrow();
  fake.jar.set("oauth", seal({ ...data, expires: Date.now() - 1000 }, binding));
  expect(
    (await GET(new Request(callback()))).headers.get("location"),
  ).toContain("failed");
  expect(api).not.toHaveBeenCalled();
});
test.each(["Owner", "Administrator"])(
  "%s callback consumes state, encrypts both tokens and blocks replay",
  async (role) => {
    fake.role = role;
    const other = "existing.myshopify.com";
    vi.stubEnv("SHOPIFY_ALLOWED_SHOPS", shop + "," + other);
    const prior = seal({ access_token: randomUUID() }, id + other);
    fake.stores[other] = prior;
    fake.jar.set(
      "oauth",
      seal({ state, shop, expires: Date.now() + 60000 }, binding),
    );
    api.mockResolvedValueOnce(Response.json(response));
    const req = new Request(callback());
    const result = await GET(req);
    expect(result.headers.get("location")).toBe(base + "/orders");
    expect(fake.save).toHaveBeenCalledOnce();
    expect(api.mock.calls[0][0]).toBe(
      "https://" + shop + "/admin/oauth/access_token",
    );
    const body = api.mock.calls[0][1].body;
    expect(body.get("code")).toBe("test-code");
    expect(body.get("expiring")).toBe("1");
    const stored = fake.stores[shop];
    expect(fake.stores[other]).toBe(prior);
    expect(Object.keys(fake.stores)).toHaveLength(2);
    expect(stored.includes(access) || stored.includes(refresh)).toBe(false);
    expect(unseal(stored, id + shop)).toMatchObject({
      access_token: access,
      refresh_token: refresh,
    });
    expect(() => unseal(stored, "wrong" + shop)).toThrow();
    expect((await GET(req)).headers.get("location")).toContain("failed");
    expect(api).toHaveBeenCalledOnce();
  },
);
test("Workers rejects Shopify redirects without forwarding credentials or retrying", async () => {
  const redirect = () => Response.redirect("https://example.invalid/", 307);
  api.mockResolvedValueOnce(redirect()).mockResolvedValueOnce(redirect());
  await expect(
    token(shop, { grant_type: "refresh_token", refresh_token: refresh }),
  ).rejects.toThrow("Unexpected redirect");
  await expect(orders(shop, access)).rejects.toThrow("Unexpected redirect");
  expect(api).toHaveBeenCalledTimes(2);
  for (const [url, init] of api.mock.calls) {
    expect(new URL(url).hostname).toBe(shop);
    expect(init.redirect).toBe("manual");
  }
});
test("refresh, unexpected grant and local allowlist", async () => {
  const payload = { grant_type: "refresh_token", refresh_token: refresh };
  api.mockResolvedValueOnce(Response.json(response));
  expect((await token(shop, payload)).expires).toBeGreaterThan(Date.now());
  expect(api.mock.calls[0][1].body.get("grant_type")).toBe("refresh_token");
  api.mockResolvedValueOnce(
    Response.json({ ...response, scope: "write_orders" }),
  );
  await expect(token(shop, payload)).rejects.toThrow();
  await expect(orders("other.myshopify.com", access)).rejects.toThrow();
  vi.stubEnv("SHOPIFY_SCOPES", "write_orders");
  await expect(orders(shop, access)).rejects.toThrow();
  expect(api).toHaveBeenCalledTimes(2);
});
test("read-only GraphQL maps real name and address fields from a simulated Shopify response", async () => {
  const node = {
    id: "gid://shopify/Order/42",
    name: "#1001",
    email: "buyer@example.com",
    phone: "not-the-recipient",
    createdAt: "2026-12-10T00:00:00Z",
    cancelledAt: null,
    displayFinancialStatus: "PAID",
    displayFulfillmentStatus: "UNFULFILLED",
    requiresShipping: true,
    shippingAddress: {
      name: "Example Recipient",
      phone: "+16045550123",
      address1: "1 Example Road",
      address2: "Apt 8",
      city: "Example City",
      provinceCode: "BC",
      zip: "V6B 1A1",
      countryCodeV2: "CA",
    },
  };
  const page = (nodes: unknown[], hasNextPage: boolean) =>
    Response.json({
      data: {
        orders: { nodes, pageInfo: { hasNextPage, endCursor: "cursor" } },
      },
    });
  api
    .mockResolvedValueOnce(page([node], true))
    .mockResolvedValueOnce(page([], false));
  const rows = await orders(shop, access);
  expect(rows[0]).toMatchObject({
    number: "#1001",
    customer: "Example Recipient",
    email: "buyer@example.com",
    phone: "+16045550123",
    address: "1 Example Road",
    line2: "Apt 8",
    city: "Example City",
    province: "BC",
    postal: "V6B 1A1",
    country: "CA",
    payment: "Paid",
    fulfillment: "Unfulfilled",
  });
  for (const [url, options] of api.mock.calls) {
    expect(url).toBe("https://" + shop + "/admin/api/2026-10/graphql.json");
    expect(options.cache).toBe("no-store");
    expect(JSON.parse(options.body).query).toMatch(/^query Orders/);
    expect(JSON.parse(options.body).query).toContain("name email createdAt");
    expect(JSON.parse(options.body).query).toContain(
      "shippingAddress{name phone",
    );
    expect(options.body).not.toContain("mutation");
  }
  expect(JSON.parse(api.mock.calls[1][1].body).variables.after).toBe("cursor");
  api.mockResolvedValueOnce(
    Response.json({ errors: [{ extensions: { code: "ACCESS_DENIED" } }] }),
  );
  await expect(orders(shop, access)).rejects.toBeInstanceOf(ShopifyAccessError);
});
test("read-only pagination backs off on throttle and stops on persistent limits", async () => {
  const ok = () =>
    Response.json({
      data: { orders: { nodes: [], pageInfo: { hasNextPage: false } } },
    });
  api
    .mockResolvedValueOnce(
      new Response(null, { status: 429, headers: { "retry-after": "0.001" } }),
    )
    .mockResolvedValueOnce(
      Response.json({ errors: [{ extensions: { code: "THROTTLED" } }] }),
    )
    .mockResolvedValueOnce(ok());
  expect(await orders(shop, access)).toEqual([]);
  expect(api).toHaveBeenCalledTimes(3);
  for (const [, o] of api.mock.calls)
    expect(JSON.parse(o.body).query).toMatch(/^query /);
  api.mockReset().mockImplementation(
    () =>
      new Response(null, {
        status: 429,
        headers: { "retry-after": "0.001" },
      }),
  );
  await expect(orders(shop, access)).rejects.toThrow();
  expect(api).toHaveBeenCalledTimes(3);
});
test("allowlist accepts both exact store domains and forbids suffix spoofing", async () => {
  vi.stubEnv("SHOPIFY_ALLOWED_SHOPS", shop + ", another.myshopify.com");
  const { allowedShop } = await import("../lib/shop");
  expect(allowedShop(shop)).toBe(true);
  expect(allowedShop("another.myshopify.com")).toBe(true);
  expect(allowedShop("other.myshopify.com")).toBe(false);
  expect(allowedShop("another.myshopify.com.invalid")).toBe(false);
  vi.stubEnv(
    "SHOPIFY_ALLOWED_SHOPS",
    " ,*,bad-.myshopify.com,https://bad.myshopify.com",
  );
  expect(allowedShop("bad-.myshopify.com")).toBe(false);
  expect(allowedShop("bad.myshopify.com")).toBe(false);
  vi.stubEnv("SHOPIFY_ALLOWED_SHOP", shop);
  vi.stubEnv("SHOPIFY_ALLOWED_SHOPS", "");
  expect(allowedShop(shop)).toBe(false);
  expect(() => callbackParams(callback(), secret)).toThrow();
  vi.stubEnv("SHOPIFY_ALLOWED_SHOPS", undefined);
  expect(allowedShop(shop)).toBe(true);
  vi.stubEnv("SHOPIFY_ALLOWED_SHOP", undefined);
  expect(allowedShop(shop)).toBe(false);
});
test.each([
  ["Shipping employee", 0],
  ["Unknown", 301000],
] as const)(
  "OAuth callback denied for %s with insufficient authority",
  async (role, age) => {
    fake.role = role;
    fake.age = age;
    fake.jar.set(
      "oauth",
      seal({ state, shop, expires: Date.now() + 60000 }, binding),
    );
    expect(
      (await GET(new Request(callback()))).headers.get("location"),
    ).toContain("failed");
    expect(api).not.toHaveBeenCalled();
    expect(fake.save).not.toHaveBeenCalled();
  },
);
