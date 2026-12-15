import { afterEach, test, expect, vi } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "../proxy";
const origin = "https://shipflow.example.invalid";
function check(
  path = "/",
  host = "shipflow.example.invalid",
  scheme = "https",
) {
  return proxy(
    new NextRequest(origin + path, {
      headers: {
        host,
        "x-forwarded-proto": scheme,
        "x-shipflow-email": "forged@example.invalid",
        "cf-access-jwt-assertion": "forged",
        "cf-access-authenticated-user-email": "forged@example.invalid",
      },
    }),
  );
}
afterEach(() => vi.unstubAllEnvs());
test.each([
  "/",
  "/login",
  "/register",
  "/forgot",
  "/api",
  "/dashboard",
  "/api/webhooks",
  "/_next/static/bundle.js",
])("origin proxy ignores all supplied identities on %s", (path) => {
  vi.stubEnv("APP_URL", origin);
  const res = check(path);
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toContain("no-store");
  expect(res.headers.get("content-security-policy")).toContain("'nonce-");
  expect(res.headers.has("strict-transport-security")).toBe(true);
  for (const k of [
    "x-shipflow-email",
    "cf-access-jwt-assertion",
    "cf-access-authenticated-user-email",
  ])
    expect(res.headers.has("x-middleware-request-" + k)).toBe(false);
});
test.each(["", origin + "/", "http://shipflow.example.invalid", "invalid"])(
  "rejects invalid origin %s",
  (url) => {
    vi.stubEnv("APP_URL", url);
    expect(check().status).toBe(403);
  },
);
test("alternate hosts, downgrade and demo fail closed", () => {
  vi.stubEnv("APP_URL", origin);
  expect(check("/", "other.workers.dev").status).toBe(403);
  expect(check("/", undefined, "http").status).toBe(403);
  vi.stubEnv("SHIPFLOW_DEMO", "true");
  expect(check().status).toBe(403);
});
