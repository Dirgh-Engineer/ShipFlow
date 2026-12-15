import { beforeAll, afterEach, test, expect, vi } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "../proxy";
import { accessGate } from "../lib/cloud-access";

const cloud = {
  APP_URL: "https://shipflow.example.invalid",
  CF_ACCESS_TEAM_DOMAIN: "shipflow-qa.cloudflareaccess.com",
  CF_ACCESS_AUD: "synthetic-audience",
};
const now = Math.floor(Date.now() / 1000);
const claims = {
  iss: "https://" + cloud.CF_ACCESS_TEAM_DOMAIN,
  aud: [cloud.CF_ACCESS_AUD],
  type: "app",
  sub: "qa",
  email: "Operator@example.invalid",
  iat: now - 5,
  nbf: now - 5,
  exp: now + 120,
};
const hash = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
let pair: CryptoKeyPair;
beforeAll(async () => {
  pair = await crypto.subtle.generateKey(
    { ...hash, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) },
    false,
    ["sign", "verify"],
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
async function token(changes: object = {}, meta: object = {}) {
  const key = await crypto.subtle.exportKey("jwk", pair.publicKey);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url !== claims.iss + "/cdn-cgi/access/certs") throw Error();
      return Response.json({ keys: [{ ...key, kid: "QA", alg: "RS256" }] });
    }),
  );
  const message = [
    { alg: "RS256", kid: "QA", typ: "JWT", ...meta },
    { ...claims, ...changes },
  ]
    .map((item) => Buffer.from(JSON.stringify(item)).toString("base64url"))
    .join(".");
  const signature = await crypto.subtle.sign(
    hash,
    pair.privateKey,
    Buffer.from(message),
  );
  return message + "." + Buffer.from(signature).toString("base64url");
}
function endpoint(
  jwt = "",
  path = "/api",
  method = "POST",
  headers: Record<string, string> = {},
) {
  return new NextRequest(cloud.APP_URL + path, {
    method,
    headers: {
      host: "shipflow.example.invalid",
      "x-shipflow-email": "forged@example.invalid",
      "cf-access-jwt-assertion": jwt,
      ...headers,
    },
  });
}
test.each([
  "/",
  "/api",
  "/dashboard",
  "/employees",
  "/login",
  "/register",
  "/api/webhooks",
  "/api/webhooks/",
  "/_next/static/bundle.js",
  "/orders.rsc",
])("no anonymous GET %s", async (path) => {
  expect(await accessGate(endpoint("", path, "GET"), cloud)).toBeNull();
});
test("only exact webhook POST enters the signed webhook handler anonymously", async () => {
  expect(await accessGate(endpoint("", "/api/webhooks"), cloud)).toEqual({
    cloud: true,
    email: "",
  });
  for (const p of [
    "/api",
    "/api/webhooks/",
    "/api/webhooks/extra",
    "/api/webhooks%2F",
    "/api/webhooks.rsc",
  ])
    expect(await accessGate(endpoint("", p), cloud)).toBeNull();
  expect(
    await accessGate(
      endpoint("", "/api/webhooks", "POST", { host: "alternate.workers.dev" }),
      cloud,
    ),
  ).toBeNull();
});
test.each([
  { email: "" },
  { email: "bad" },
  { sub: "" },
  { type: "org" },
  { aud: ["another"] },
  { iss: "https://wrong.invalid" },
  { exp: now - 1 },
  { nbf: now + 600 },
  { iat: now + 600 },
])("denies signed but invalid claim %o", async (updates) => {
  expect(await accessGate(endpoint(await token(updates)), cloud)).toBeNull();
});
test("rejects invalid signature, unknown key, non-RSA and missing deployment configuration", async () => {
  const valid = await token();
  for (const value of [
    valid.slice(0, -6) + "ABC123",
    await token({}, { kid: "other" }),
    await token({}, { alg: "none" }),
  ])
    expect(await accessGate(endpoint(value), cloud)).toBeNull();
  for (const config of [
    {},
    { ...cloud, CF_ACCESS_TEAM_DOMAIN: "attacker.invalid" },
    { ...cloud, SHIPFLOW_DEMO: "true" },
    { ...cloud, CF_ACCESS_AUD: "" },
  ])
    expect(await accessGate(endpoint(valid), config)).toBeNull();
  const wrongHeaders: Record<string, string>[] = [
    { host: "other.example.invalid" },
    { "x-forwarded-proto": "http" },
  ];
  for (const headers of wrongHeaders)
    expect(
      await accessGate(endpoint(valid, "/api", "POST", headers), cloud),
    ).toBeNull();
});
test("verified identity replaces forged identity on OAuth and API, adds CSP, never copies JWT", async () => {
  for (const [k, v] of Object.entries(cloud)) vi.stubEnv(k, v);
  vi.stubEnv("SHIPFLOW_DEMO", "false");
  for (const action of ["GET", "POST"]) {
    const result = await proxy(endpoint(await token(), "/api", action));
    expect(result.headers.get("x-middleware-request-x-shipflow-email")).toBe(
      "operator@example.invalid",
    );
    expect(
      result.headers.has("x-middleware-request-cf-access-jwt-assertion"),
    ).toBe(false);
    expect(result.headers.get("cache-control")).toContain("no-store");
    expect(result.headers.get("content-security-policy")).toContain("'nonce-");
  }
  expect((await proxy(endpoint())).status).toBe(403);
});
test("loopback strips claimed identity and refuses non-loopback host", async () => {
  const origin = "http://localhost:3000";
  vi.stubEnv("APP_URL", origin);
  const local = (host: string) =>
    new NextRequest(origin + "/dashboard", {
      headers: { host, "x-shipflow-email": "forged@example.invalid" },
    });
  const result = await proxy(local("127.0.0.1:3000"));
  expect(result.status).toBe(200);
  expect(result.headers.has("x-middleware-request-x-shipflow-email")).toBe(
    false,
  );
  expect((await proxy(local("alternate.example.invalid"))).status).toBe(403);
});

test("denials log only a fixed server-side reason and return an opaque 403", async () => {
  for (const [key, value] of Object.entries(cloud)) vi.stubEnv(key, value);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    for (const [jwt, reason] of [
      ["", "assertion_missing"],
      ["malformed.private.input", "jwt_header"],
      [await token({ aud: ["other"] }), "audience"],
      [await token({ iss: "https://other.invalid" }), "issuer"],
      [await token({ email: "" }), "identity"],
      [await token({ exp: now - 1 }), "lifetime"],
      [await token({}, { kid: "unknown" }), "key_unknown"],
    ]) {
      warn.mockClear();
      const response = await proxy(
        endpoint(jwt, "/login", "GET", {
          "cf-access-authenticated-user-email": "forged@example.invalid",
        }),
      );
      expect(response.status).toBe(403);
      expect(await response.text()).toBe("Access denied");
      expect(response.headers.get("cache-control")).toContain("no-store");
      expect(warn.mock.calls).toEqual([
        [
          JSON.stringify({
            source: "shipflow.security",
            event: "proxy.denied",
            reason,
          }),
        ],
      ]);
    }
  } finally {
    warn.mockRestore();
  }
});

test("Workers fetches signing keys without following redirects or trusting a redirect body", async () => {
  const jwt = await token();
  const domain = "redirect-test.cloudflareaccess.com";
  const fetchKeys = vi.fn(async () =>
    Response.json(
      { keys: [{ kid: "QA", kty: "RSA" }] },
      { status: 302, headers: { location: "https://other.invalid/keys" } },
    ),
  );
  vi.stubGlobal("fetch", fetchKeys);
  const report = vi.fn();
  expect(
    await accessGate(
      endpoint(jwt),
      { ...cloud, CF_ACCESS_TEAM_DOMAIN: domain },
      report,
    ),
  ).toBeNull();
  expect(fetchKeys).toHaveBeenCalledExactlyOnceWith(
    "https://" + domain + "/cdn-cgi/access/certs",
    expect.objectContaining({ redirect: "manual" }),
  );
  expect(report.mock.calls).toEqual([["keys_unavailable"]]);
});

test("deployment failures never include the raw binding or fetch error", async () => {
  const jwt = await token();
  vi.stubGlobal("fetch", async () => {
    throw Error("private error");
  });
  for (const [env, reason] of [
    [{}, "origin_missing"],
    [{ ...cloud, APP_URL: cloud.APP_URL + "/" }, "origin_invalid"],
    [{ ...cloud, CF_ACCESS_TEAM_DOMAIN: claims.iss }, "team_format"],
    [{ ...cloud, CF_ACCESS_AUD: "" }, "audience_missing"],
    [
      { ...cloud, CF_ACCESS_TEAM_DOMAIN: "unreachable.cloudflareaccess.com" },
      "keys_unavailable",
    ],
  ] as const) {
    const report = vi.fn();
    expect(await accessGate(endpoint(jwt), env, report)).toBeNull();
    expect(report.mock.calls).toEqual([[reason]]);
  }
});
