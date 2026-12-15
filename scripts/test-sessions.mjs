// Loopback-only test of real Next cookie serialization, Supabase JS and Edge.
// The disposable identity service has no hosted credentials or customer data.
import { chromium, expect } from "@playwright/test";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";

const email = "owner@example.invalid",
  id = randomUUID(),
  sid = randomUUID(),
  factor = randomUUID();
const user = {
  id,
  email,
  email_confirmed_at: new Date().toISOString(),
  factors: [{ id: factor, status: "verified", factor_type: "totp" }],
};
const state = {
  stores: {},
  members: { [email]: "Owner" },
  identities: { [email]: id },
  packages: [],
  senders: [],
  templates: [],
  history: [],
  audit: [],
};
const encoded = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
let rotations = 0,
  logouts = 0,
  active = true,
  refresh = "",
  expiry = 0;
function tokens(aal, seconds = 3600) {
  const exp = Math.floor(Date.now() / 1000) + seconds;
  refresh = randomUUID();
  return {
    user,
    token_type: "bearer",
    expires_in: seconds,
    expires_at: exp,
    refresh_token: refresh,
    access_token: [
      encoded({ alg: "HS256", typ: "JWT" }),
      encoded({ aal, exp, session_id: sid, sub: id }),
      randomBytes(32).toString("base64url"),
    ].join("."),
  };
}
const provider = createServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  const path = url.pathname;

  let body = "";
  for await (const b of req) body += b;
  const json = (payload, status = 200) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(payload));
  };
  if (path === "/rest/v1/rpc/take_request") return json(true);
  if (path === "/rest/v1/memberships") return json([{ org: id }]);
  if (path === "/rest/v1/organizations") return json({ state, revision: 0 });
  if (path === "/auth/v1/token") {
    if (url.searchParams.get("grant_type") === "password") {
      active = true;
      const session = tokens("aal1", 4);
      expiry = session.expires_at * 1000;
      return json(session);
    }
    if (!active || JSON.parse(body).refresh_token !== refresh)
      return json({ message: "Revoked" }, 400);
    rotations++;
    return json(tokens("aal1"));
  }
  if (path === "/auth/v1/user" && active) return json(user);
  if (path === "/auth/v1/logout") {
    active = false;
    logouts++;
    return json({});
  }
  return json({ message: "Denied" }, 401);
});
provider.listen(0, "127.0.0.1");
await once(provider, "listening");
const port = "3198",
  origin = "http://127.0.0.1:" + port;
const profile = await mkdtemp(join(tmpdir(), "shipflow-session-test-"));
const server = spawn(
  process.execPath,
  ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", port],
  {
    stdio: "inherit",
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      TMP: process.env.TMP,
      TEMP: process.env.TEMP,
      APP_URL: origin,
      SHIPFLOW_ORG_ID: id,
      SHIPFLOW_DEMO: "false",
      SHIPFLOW_RETENTION_ENABLED: "false",
      SUPABASE_URL: "http://127.0.0.1:" + provider.address().port,
      SUPABASE_SECRET_KEY: randomUUID(),
      SUPABASE_SERVICE_ROLE_KEY: "",
      SUPABASE_PUBLISHABLE_KEY: randomUUID(),
      TOKEN_KEY: randomBytes(32).toString("base64"),
      SHOPIFY_CLIENT_ID: "",
      SHOPIFY_CLIENT_SECRET: "",
      NEXT_TELEMETRY_DISABLED: "1",
    },
  },
);
let browser;
async function open() {
  browser = await chromium.launchPersistentContext(profile, {
    channel: "msedge",
    headless: true,
  });
  const page = await browser.newPage();
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.abort(),
  );
  page.setDefaultTimeout(8000);
  return page;
}
async function login(page, remember) {
  await page.goto(origin + "/login");
  await page.getByLabel("Work email").fill(email);
  await page
    .getByLabel("Password", { exact: true })
    .fill("Aa7!" + randomUUID());
  const checkbox = page.getByRole("checkbox", { name: /Remember me/ });
  await expect(checkbox).not.toBeChecked();
  if (remember) await checkbox.check();
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL("**/dashboard");
  await expect(
    page.getByRole("button", { name: "Sign out" }).first(),
  ).toBeVisible();
  const cookies = (await browser.cookies()).filter((c) =>
    ["sessionGuard", "access", "refresh", "tenant"].includes(c.name),
  );
  expect(cookies.length).toBe(4);
  for (const c of cookies) {
    expect(c.httpOnly && c.sameSite === "Lax").toBe(true);
    if (remember)
      expect(Math.abs(c.expires - Date.now() / 1000 - 2592000)).toBeLessThan(
        30,
      );
    else expect(c.expires).toBe(-1);
  }
}
try {
  for (let i = 0; ; i++) {
    await delay(250);
    if (i > 60 || server.exitCode !== null)
      throw Error("Local app unavailable");
    if ((await fetch(origin + "/login").catch(() => null))?.ok) break;
  }
  for (const path of ["/", "/login", "/forgot", "/register"]) {
    const publicPage = await fetch(origin + path, { redirect: "manual" });
    expect(publicPage.status).toBe(200);
    expect(publicPage.headers.get("x-robots-tag")).toContain("noindex");
    expect(publicPage.headers.get("cache-control")).toContain("no-store");
    expect(await publicPage.text()).not.toContain(email);
  }
  for (const path of [
    "/dashboard",
    "/orders",
    "/history",
    "/employees",
    "/settings",
    "/account",
    "/audit",
    "/privacy",
    "/stores",
  ]) {
    const denied = await fetch(origin + path, {
      redirect: "manual",
      headers: { cookie: "sessionGuard=invalid" },
    });
    expect([307, 308]).toContain(denied.status);
    expect(new URL(denied.headers.get("location"), origin).pathname).toBe(
      "/login",
    );
  }
  for (const action of [
    "load",
    "export",
    "member",
    "connect",
    "register",
    "mfa",
    "enroll",
    "resume",
  ]) {
    const denied = await fetch(origin + "/api", {
      method: "POST",
      headers: {
        origin,
        "Content-Type": "application/json",
        "x-shipflow-email": email,
      },
      body: JSON.stringify({ action }),
    });
    expect(denied.status).toBe(400);
    expect(Object.keys(await denied.json())).toEqual(["error"]);
  }
  console.log(
    "PASS anonymous page boundaries, no indexing, no registration and protected API",
  );
  let page = await open();
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(origin + "/");
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.setViewportSize({ width: 1280, height: 800 });
  await login(page, true);
  await browser.close();
  await delay(Math.max(0, expiry - Date.now() + 300));
  page = await open();
  await page.goto(origin + "/");
  await page.waitForURL("**/dashboard");
  await page.goto(origin + "/account");
  await expect(page.getByRole("heading", { name: email })).toBeVisible();
  expect(rotations).toBeGreaterThan(0);
  expect(
    (await browser.cookies()).find((c) => c.name === "refresh")?.value ===
      refresh,
  ).toBe(true);
  console.log("PASS remembered profile reopened and expired token rotated");
  await page.getByRole("button", { name: "Sign out" }).first().click();
  await page.waitForURL("**/login");
  expect(logouts).toBe(1);
  expect(
    (await browser.cookies()).some((c) =>
      ["sessionGuard", "access", "refresh", "tenant"].includes(c.name),
    ),
  ).toBe(false);
  await browser.close();
  page = await open();
  await page.goto(origin + "/account");
  await page.waitForURL("**/login");
  console.log("PASS logout survived restart");
  await login(page, false);
  active = false;
  await page.goto(origin + "/account");
  await page.waitForURL("**/login");
  console.log("PASS browser-only cookies and revoked identity denial");
} finally {
  if (server.exitCode === null) server.kill();
  provider.close();
  await browser?.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 3 });
}
