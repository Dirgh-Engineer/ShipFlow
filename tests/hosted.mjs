import { createClient } from "@supabase/supabase-js";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { chromium } from "@playwright/test";
// Legacy public-signup harness can mutate hosted identities. Retired for invitation-only deployments.
if (process.argv.length)
  throw new Error(
    "Retired hosted harness. Use npm test and the isolated browser suite.",
  );
const e = process.env,
  origin = "http://localhost:3000";
if (
  process.argv[2] !== "--temporary-users" ||
  e.APP_URL !== origin ||
  !/^https:\/\/[a-z0-9]+\.supabase\.co\/?$/.test(e.SUPABASE_URL)
)
  throw Error("Local integration configuration required");
const client = (key) =>
  createClient(e.SUPABASE_URL, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
const service = client(e.SUPABASE_SECRET_KEY || e.SUPABASE_SERVICE_ROLE_KEY);
const guest = client(e.SUPABASE_PUBLISHABLE_KEY);
const created = new Map();
let failures = 0;
function check(label, ok) {
  console.log(ok ? "PASS" : "FAIL", label);
  if (!ok) failures++;
  return ok;
}
function code(r) {
  return /^[a-z0-9_]{1,48}$/i.test(r.error?.code || "")
    ? r.error.code
    : "unknown";
}
function jar() {
  const cookies = new Map();
  return {
    cookies,
    async post(action, params = {}) {
      const r = await fetch(origin + "/api", {
        method: "POST",
        redirect: "error",
        headers: {
          origin,
          "Content-Type": "application/json",
          cookie: [...cookies].map(([k, v]) => k + "=" + v).join("; "),
        },
        body: JSON.stringify({ action, ...params }),
      });
      for (const c of r.headers.getSetCookie()) {
        const [key, value] = c.split(";")[0].split("=");
        if (value) cookies.set(key, value);
        else cookies.delete(key);
      }
      return await r.json();
    },
  };
}
const credentials = () => ({
  email: "shipflow-qa-" + randomUUID() + "@example.com",
  password: randomBytes(28).toString("base64url") + "!aB7",
});
async function account() {
  const creds = credentials();
  const link = await service.auth.admin.generateLink({
    type: "signup",
    ...creds,
  });
  if (link.error) {
    console.log("Signup link result", code(link));
    const admin = await service.auth.admin.createUser({
      ...creds,
      email_confirm: true,
    });
    if (admin.error) {
      console.log("Auth creation", code(admin));
      throw Error();
    }
    created.set(admin.data.user.id, creds.email);
  } else {
    created.set(link.data.user.id, creds.email);
    const verification = await client(
      e.SUPABASE_PUBLISHABLE_KEY,
    ).auth.verifyOtp({
      token_hash: link.data.properties.hashed_token,
      type: "signup",
    });
    if (!check("Hosted signup link verification", !!verification.data.session))
      throw Error();
  }
  const app = jar();
  const login = await app.post("login", creds);
  if (
    !check(
      "ShipFlow password login",
      login.url === "/dashboard" && app.cookies.has("refresh"),
    )
  )
    throw Error();
  const load = await app.post("load", { settings: true });
  if (
    !check(
      "Owner workspace provisioned",
      load.role === "Owner" &&
        load.email === creds.email &&
        created.has(load.id) &&
        !load.demo &&
        !load.stores.length,
    )
  )
    throw Error();
  const user = client(e.SUPABASE_PUBLISHABLE_KEY);
  const session = await user.auth.setSession({
    access_token: app.cookies.get("access"),
    refresh_token: app.cookies.get("refresh"),
  });
  if (
    !check(
      "Session verified against hosted Auth",
      session.data.user?.id === load.id,
    )
  )
    throw Error();
  return { app, creds, load, user };
}
const columns = {
  organizations: "state",
  memberships: "org,user_id,role",
  connected_stores: "ciphertext",
  export_batches: "id",
  exported_orders: "order_id",
  audit_logs: "event",
  privacy_requests: "payload",
  limits: "bucket",
};
async function policies(c, role, id) {
  await Promise.all(
    Object.entries(columns).map(async ([table, cols]) => {
      const q = c.from(table).select(cols);
      const r = await (table === "memberships" && id ? q : q.limit(0));
      check(
        role + " " + table,
        table === "memberships" && id
          ? r.data?.length === 1 &&
              r.data[0].user_id === id &&
              r.data[0].org === id
          : r.error?.code === "42501",
      );
    }),
  );
}
async function browserCheck(creds) {
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    await page.goto(origin + "/privacy");
    check(
      "Merchant disclosure and XLSX warning",
      (await page
        .getByText(/Downloaded spreadsheets are unencrypted/)
        .count()) === 1,
    );
    await page.goto(origin + "/register");
    check(
      "Registration minimum length",
      (await page.locator("input[type=password]").getAttribute("minlength")) ===
        "15",
    );
    await page.goto(origin + "/dashboard");
    await page.waitForURL(origin + "/login");
    check("Anonymous dashboard redirects to login", true);
    await page.getByLabel("Email").fill(creds.email);
    await page.getByLabel("Password").fill(creds.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL(origin + "/dashboard");
    await page.getByText("Connect Shopify Store", { exact: true }).waitFor();
    check(
      "Authenticated browser dashboard, no demo",
      (await page.getByText("DEMO MODE").count()) === 0,
    );
    await page.reload();
    await page.getByText("Connect Shopify Store", { exact: true }).waitFor();
    await page.goto(origin + "/stores");
    await page.getByText("data use and retention").waitFor();
    check("Pre-connection merchant notice", true);
    const cookies = await page.context().cookies();
    check(
      "Reload preserves HttpOnly session",
      ["access", "refresh"].every((k) =>
        cookies.some((c) => c.name === k && c.httpOnly && c.sameSite === "Lax"),
      ),
    );
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.waitForURL(origin + "/login");
    check(
      "Browser logout",
      !(await page.context().cookies()).some((c) =>
        ["access", "refresh"].includes(c.name),
      ),
    );
  } finally {
    await browser.close();
  }
}
async function main() {
  if (!check("Demo disabled", (await jar().post("mode")).demo === false))
    throw Error();
  await policies(guest, "anonymous");
  const a = await account(),
    b = await account();
  await browserCheck(a.creds);
  if (e.SHOPIFY_ALLOWED_SHOPS === "shipflow-test-score.myshopify.com") {
    const shop = e.SHOPIFY_ALLOWED_SHOPS;
    const denied = await a.app.post("connect", {
      shop: "other.myshopify.com",
      version: a.load.version,
    });
    check("Other Shopify domains blocked", !!denied.error && !denied.url);
    const result = await a.app.post("connect", {
      shop,
      version: a.load.version,
    });
    const target = new URL(result.url);
    check(
      "Development store OAuth origin and route",
      target.origin === "https://" + shop &&
        target.pathname === "/admin/oauth/authorize",
    );
    check(
      "Client ID and exact read-only scope",
      target.searchParams.get("client_id") === e.SHOPIFY_CLIENT_ID &&
        target.searchParams.get("scope") === "read_orders",
    );
    check(
      "Exact callback",
      target.searchParams.get("redirect_uri") === origin + "/api",
    );
    check(
      "Opaque state cookie and no client secret in response",
      !!a.app.cookies.get("oauth") &&
        !!target.searchParams.get("state") &&
        !a.app.cookies
          .get("oauth")
          .includes(target.searchParams.get("state")) &&
        !result.url.includes(e.SHOPIFY_CLIENT_SECRET),
    );
    const invalid = await fetch(
      origin + "/api?shop=" + shop + "&hmac=invalid",
      { redirect: "manual" },
    );
    check(
      "Invalid callback refused",
      invalid.headers.get("location") === origin + "/stores?failed=1",
    );
  }
  await policies(a.user, "signed-in", a.load.id);
  check("Distinct tenants", a.load.id !== b.load.id);
  const denial = await b.app.post("load", { org: a.load.id, settings: true });
  check("Cross-tenant read denied", denial.error === "Access denied");
  const settings = {
    index: 0,
    version: a.load.version,
    fields: {
      Name: "ShipFlow QA",
      Weight: "1",
      "Number of packages": "1",
      "Weight unit": "kg",
      Length: "1",
      Width: "1",
      Height: "1",
      "Dimension unit": "cm",
      Description: "QA",
      "PO boxes": "No",
    },
  };
  check(
    "Cross-tenant write denied",
    (await b.app.post("package", { ...settings, org: a.load.id })).error ===
      "Access denied",
  );
  const own = await a.app.post("package", settings);
  check("Owner saved test profile", own.packages?.length === 1);
  check(
    "Second tenant sees no profile",
    (await b.app.post("load", { settings: true })).packages?.length === 0,
  );
  const member = await a.app.post("member", {
    version: own.version,
    email: b.creds.email,
    fields: { Role: "Viewer" },
  });
  check(
    "Verified employee added",
    member.members?.[b.creds.email] === "Viewer",
  );
  const joined = await b.app.post("load", { org: a.load.id, settings: true });
  check(
    "Explicit Viewer access",
    joined.role === "Viewer" && joined.packages?.length === 1,
  );
  check(
    "Viewer privacy projection",
    !joined.senders.length &&
      !joined.history.length &&
      !joined.audit.length &&
      !Object.keys(joined.members).length,
  );
  check(
    "Viewer write denied",
    (
      await b.app.post("package", {
        ...settings,
        org: a.load.id,
        version: member.version,
      })
    ).error === "Administrator required.",
  );
  await a.app.post("member", {
    version: member.version,
    email: b.creds.email,
    fields: { Role: "Remove" },
  });
  check(
    "Revoked member blocked",
    (await b.app.post("load", { org: a.load.id, settings: true })).error ===
      "Access denied",
  );
  const oid = a.load.id,
    domain = "qa.invalid",
    gid = "gid://shopify/Order/42";
  if (!created.has(oid)) throw Error();
  const { data: row } = await service
    .from("organizations")
    .select("state,revision")
    .eq("id", oid)
    .single();
  row.state.history.push({
    id: randomUUID(),
    shop: domain,
    time: "2020-01-01T00:00:00Z",
    orders: [{ id: gid, number: "#42" }],
    template: "QA",
    by: a.creds.email,
    result: "Exported",
  });
  await service
    .from("organizations")
    .update({ state: row.state, revision: row.revision + 1 })
    .eq("id", oid)
    .eq("revision", row.revision)
    .throwOnError();
  await a.app.post("load", { settings: true });
  const { data: clean } = await service
    .from("organizations")
    .select("state")
    .eq("id", oid)
    .contains("state", { retired: { [domain]: [] } })
    .single();
  check(
    "Hosted retention and scoped fingerprint",
    clean?.state.history.length === 0 &&
      clean.state.retired[domain].includes(
        createHash("sha256").update([oid, domain, gid].join("|")).digest("hex"),
      ),
  );
  for (const { app, creds } of [a, b]) {
    const refresh = app.cookies.get("refresh");
    const logout = await app.post("logout");
    check(
      "Logout and cookie removal",
      logout.url === "/login" &&
        !app.cookies.has("access") &&
        !app.cookies.has("refresh"),
    );
    check(
      "Session required after logout",
      (await app.post("load", { settings: true })).error === "Sign in required",
    );
    const invalid = await client(
      e.SUPABASE_PUBLISHABLE_KEY,
    ).auth.refreshSession({ refresh_token: refresh });
    check("Refresh token revoked", !!invalid.error && !invalid.data.session);
    check(
      "Invalid password refused",
      !(await app.post("login", { ...creds, password: randomUUID() })).url,
    );
  }
}
try {
  await main();
} catch {
  check("Hosted test run completed", false);
} finally {
  for (const [id, email] of created) {
    const found = await service.auth.admin.getUserById(id);
    if (found.data.user?.email !== email) {
      check("Test identity matched before cleanup", false);
      continue;
    }
    const removed = await service.auth.admin.deleteUser(id);
    const remaining = await service
      .from("organizations")
      .select("id")
      .eq("id", id);
    check(
      "Test user and workspace removed",
      !removed.error && remaining.data?.length === 0,
    );
  }
  process.exitCode = failures ? 1 : 0;
}
