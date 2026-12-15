import { test, beforeEach, vi, expect, afterEach } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { initial } from "../lib/model";
import { authorizedStores, canSignIn } from "../lib/authz";
import {
  authenticate,
  manageMember,
  logout,
  staffDirectory,
  changePassword,
} from "../lib/auth";
import { context, validateGuard } from "../lib/session";
import { seal } from "../lib/shop";

const account = "synthetic@example.invalid",
  org = randomUUID(),
  worker = randomUUID(),
  manager = randomUUID(),
  sid = randomUUID(),
  shop = "test-a.myshopify.com",
  other = "test-b.myshopify.com";
const jar = new Map<string, string>();
const ages = new Map<string, number | undefined>();
let serverSession = true;
let burst: "allow" | "deny" | "missing" = "allow";
const configured = () => ({
  ...initial(false),
  stores: { [shop]: "synthetic-a", [other]: "synthetic-b" },
});
let s: ReturnType<typeof configured>;
let uid: string, email: string, visible: boolean, rev: number;
const token = (level: string) =>
  "a." +
  Buffer.from(JSON.stringify({ session_id: sid, aal: level })).toString(
    "base64url",
  ) +
  ".b";
const password = () => "Aa7!" + randomBytes(31).toString("hex");
const user = () => ({
  id: uid,
  email,
  email_confirmed_at: "yes",
  user_metadata: { shipflow_org: org },
});
const signin = () => ({
  data: {
    session: { access_token: token("aal1"), refresh_token: randomUUID() },
    user: user(),
  },
});
const auth = {
  signInWithPassword: vi.fn(async () => signin()),
  verifyOtp: vi.fn(async () => signin()),
  getUser: vi.fn(async () => ({ data: { user: user() } })),
  updateUser: vi.fn(async () => ({ error: null })),
  signOut: vi.fn(async () => ({ error: null })),
  setSession: async ({
    access_token,
    refresh_token,
  }: {
    access_token: string;
    refresh_token: string;
  }) => ({ data: { user: user(), session: { access_token, refresh_token } } }),
  admin: {
    signOut: vi.fn(async () => ({ error: null })),
    generateLink: vi.fn(async ({ email }: { email: string }) => ({
      data: {
        properties: { hashed_token: randomBytes(32).toString("hex") },
        user: {
          email,
          email_confirmed_at: null,
          id: worker,
          created_at: new Date().toISOString(),
        },
      },
    })),
    getUserById: vi.fn(async () => ({ data: { user: user() } })),
  },
  exchangeCodeForSession: vi.fn(async () => signin()),
  resetPasswordForEmail: vi.fn(async () => ({ error: null })),
};
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (key: string) => ({ value: jar.get(key) }),
    set: (
      key: string,
      value: string,
      opts: { httpOnly: boolean; maxAge: number; sameSite: string },
    ) => {
      expect(opts.httpOnly).toBe(true);
      expect(opts.sameSite).toBe("lax");
      ages.set(key, opts.maxAge);
      if (opts.maxAge === 0) jar.delete(key);
      else jar.set(key, value);
    },
  }),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth,
    rpc: async (k: string) => ({
      error:
        k === "shipflow_burst" && burst === "missing"
          ? { code: "PGRST202" }
          : null,
      data:
        k === "shipflow_burst"
          ? burst === "allow"
          : k === "verified_employee"
            ? worker
            : k === "shipflow_session"
              ? serverSession
              : true,
    }),
    from: (table: string) => {
      let update: { state: typeof s; revision: number } | undefined;
      const query = {
        eq: () => query,
        select: () => {
          if (!update) return query;
          s = structuredClone(update.state);
          rev = update.revision;
          return { data: [{ id: org }] };
        },
        single: () => query,
        update: (row: { state: typeof s; revision: number }) => {
          update = row;
          return query;
        },
        throwOnError: async () => ({
          data:
            table === "memberships"
              ? visible
                ? [{ org }]
                : []
              : { state: structuredClone(s), revision: rev },
        }),
      };
      return query;
    },
  }),
}));
function setup(role: string) {
  s = configured();
  uid = role === "Owner" ? org : role === "Administrator" ? manager : worker;
  email = account;
  s.members[email] = role;
  s.identities[email] = uid;
  if (role === "Shipping employee" || role === "Administrator")
    s.staff = {
      [email]: {
        name: "Synthetic Staff",
        uid,
        stores: [shop],
        role,
        status: "Active",
        created: new Date().toISOString(),
        revokedAt: 1,
      },
    };
  serverSession = true;
  burst = "allow";
  visible = true;

  rev = 0;
}
beforeEach(() => {
  vi.stubEnv("TOKEN_KEY", randomBytes(32).toString("base64"));
  jar.clear();
  ages.clear();
  setup("Owner");
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});
const begin = () =>
  authenticate({ action: "login", email, password: password(), fields: {} });
for (const role of ["Owner", "Administrator", "Shipping employee"]) {
  test(
    role + " signs in with a password and sees only authorized stores",
    async () => {
      setup(role);
      expect(await begin()).toEqual({ url: "/dashboard" });
      const session = await context();
      expect(session.role).toBe(role);
      expect(authorizedStores(session.s, session.role, session.email)).toEqual(
        role === "Shipping employee" ? [shop] : [shop, other],
      );
      await expect(context(randomUUID())).rejects.toThrow("Access denied");
      await logout();
      expect(jar.size).toBe(0);
      await expect(context()).rejects.toThrow("Sign in required");
    },
  );
}

test("public registration and obsolete challenge actions cannot create a session", async () => {
  for (const action of ["register", "enroll", "mfa"])
    await expect(
      authenticate({ action, email, password: password(), fields: {} }),
    ).rejects.toThrow();
  expect(jar.size).toBe(0);
});
test("missing membership, wrong workspace and legacy unassigned staff are denied", async () => {
  visible = false;
  await expect(begin()).rejects.toThrow();
  visible = true;
  vi.stubEnv("SHIPFLOW_ORG_ID", randomUUID());
  await expect(begin()).rejects.toThrow();
  vi.stubEnv("SHIPFLOW_ORG_ID", org);
  setup("Shipping employee");
  delete s.staff;
  await expect(begin()).rejects.toThrow();
  expect(authorizedStores(s, "Shipping employee", email)).toEqual([]);
});
test("a changed session id, forged guard, expired guard or wrong identity fails", async () => {
  await begin();
  const guard = jar.get("sessionGuard")!;
  expect(() =>
    validateGuard(token("aal1"), guard, { ...user(), id: worker }),
  ).toThrow();
  expect(() => validateGuard(token("aal1"), guard + "aaa", user())).toThrow();
  for (const patch of [
    { sid: randomUUID() },
    { start: Date.now() - 30 * 86400000 },
    { start: Date.now() + 60000 },
  ]) {
    const forged = seal(
      { uid, email, sid, start: Date.now(), remember: true, ...patch },
      "shipflow-session-v3",
    );
    expect(() => validateGuard(token("aal1"), forged, user())).toThrow();
  }
  jar.set("sessionGuard", "bad");
  await expect(context()).rejects.toThrow();
});
test("password changes require a live identity and revoke sessions", async () => {
  await begin();
  const ctx = await context();
  await expect(changePassword(ctx, "weak")).rejects.toThrow();
  await changePassword(ctx, password());
  expect(jar.has("access")).toBe(false);
  expect(auth.signOut).toHaveBeenCalledWith({ scope: "global" });
});
test("password reset needs a browser-bound code and clears any login", async () => {
  await authenticate({ action: "forgot", email, fields: {} });
  expect(auth.resetPasswordForEmail).toHaveBeenCalledOnce();
  const input = {
    action: "recover",
    code: randomUUID(),
    password: password(),
    fields: {},
  };
  await expect(authenticate(input)).rejects.toThrow();
  jar.set("verifier", "test-only");
  expect(await authenticate(input)).toEqual({ url: "/login" });
  expect(jar.size).toBe(0);
  expect(auth.updateUser).toHaveBeenCalledOnce();
});
test("invitation is bound to one identity, expires, rotates, revokes and works once", async () => {
  await begin();
  const ctx = await context(),
    target = "worker@example.invalid";
  const run = async (Operation: string) =>
    manageMember(ctx, {
      action: "member",
      email: target,
      fields: { Name: "Worker", Role: "Shipping employee", Operation },
      assigned: [shop],
      version: ctx.version(),
    });
  const invite = async (task: string) => {
    const result = await run(task);
    if (!("invitation" in result) || !result.invitation)
      throw Error("Missing invitation");
    const link = new URL(result.invitation);
    expect(link.search).toBe("");
    const invitation = new URLSearchParams(link.hash.slice(1)).get(
      "invitation",
    )!;
    expect(JSON.stringify(s)).not.toContain(invitation);
    return {
      action: "activate",
      org,
      invitation,
      password: password(),
      fields: {},
    };
  };
  const first = await invite("Invite");
  expect(s.members[target]).toBeUndefined();
  await run("Cancel");
  await expect(authenticate(first)).rejects.toThrow();
  const second = await invite("Resend");
  const third = await invite("Resend");
  await expect(authenticate(second)).rejects.toThrow();
  expect(auth.verifyOtp).not.toHaveBeenCalled();
  await expect(authenticate(third)).rejects.toThrow();
  expect(auth.updateUser).not.toHaveBeenCalled();
  const current = await invite("Resend");
  uid = worker;
  email = target;
  vi.useFakeTimers();
  const now = Date.now();
  vi.setSystemTime(now + 3600001);
  await expect(authenticate(current)).rejects.toThrow();
  vi.setSystemTime(now + 100);
  expect(await authenticate(current)).toEqual({ url: "/login" });
  await expect(authenticate(current)).rejects.toThrow();
  expect(auth.updateUser).toHaveBeenCalledOnce();
  expect(s.staff?.[target].status).toBe("Active");
  expect(s.staff?.[target].inviteDigest).toBeUndefined();
  expect(await begin()).toEqual({ url: "/dashboard" });
  s.staff![target].revokedAt = Date.now();
  await expect(context()).rejects.toThrow();
});
test("missing throttle RPC is distinct from rate limiting and both fail closed", async () => {
  vi.stubEnv("APP_URL", "https://shipflow.example.invalid");
  vi.stubEnv("SHIPFLOW_ORG_ID", org);
  vi.resetModules();
  const api = await import("../lib/auth");
  const attempt = () =>
    api.authenticate({
      action: "login",
      email,
      password: password(),
      fields: {},
    });
  burst = "missing";
  await expect(attempt()).rejects.toThrow("service unavailable");
  burst = "deny";
  await expect(attempt()).rejects.toThrow("Too many requests.");
  expect(auth.signInWithPassword).not.toHaveBeenCalled();
  expect(jar.size).toBe(0);
});
test("server session revocation blocks login and existing cookies", async () => {
  vi.stubEnv("APP_URL", "https://shipflow.example.invalid");
  vi.stubEnv("SHIPFLOW_ORG_ID", org);
  vi.resetModules();
  const api = await import("../lib/auth"),
    sessions = await import("../lib/session");
  const login = () =>
    api.authenticate({
      action: "login",
      email,
      password: password(),
      fields: {},
    });
  await login();
  serverSession = false;
  await expect(sessions.context()).rejects.toThrow();
  await expect(login()).rejects.toThrow();
});
test.each([true, false])(
  "remember %s stays bounded by 30 days across refresh",
  async (remember) => {
    vi.useFakeTimers();
    const start = Date.now();
    await authenticate({
      action: "login",
      email,
      password: password(),
      remember,
      fields: {},
    });
    for (const name of ["sessionGuard", "access", "refresh", "tenant"])
      expect(ages.get(name)).toBe(remember ? 2592000 : undefined);
    vi.setSystemTime(start + 86400000);
    vi.spyOn(auth, "setSession").mockImplementationOnce(async () => ({
      data: {
        user: user(),
        session: { access_token: token("aal1"), refresh_token: randomUUID() },
      },
    }));
    await context();
    expect(ages.get("refresh")).toBe(remember ? 29 * 86400 : undefined);
    vi.setSystemTime(start + 30 * 86400000);
    await expect(context()).rejects.toThrow();
  },
);
test("logout still clears all cookies on provider failure", async () => {
  await begin();
  auth.admin.signOut.mockRejectedValueOnce(Error("offline"));
  await expect(logout()).rejects.toThrow("revocation could not be confirmed");
  expect(jar.size).toBe(0);
});
test("administrator manages an employee through invitation, verification, assignment, revocation and reactivation", async () => {
  setup("Administrator");
  await begin();

  const ctx = await context(),
    target = "employee@example.invalid";
  const act = (
    Operation: string,
    assigned = [shop],
    Role = "Shipping employee",
  ) =>
    manageMember(ctx, {
      action: "member",
      email: target,
      version: ctx.version(),
      assigned,
      fields: { Operation, Role, Name: "Employee" },
    });
  await act("Invite");
  expect(ctx.s.staff?.[target]?.status).toBe("Pending");
  await act("Resend");
  await act("Assign");
  expect(authorizedStores(ctx.s, "Shipping employee", target)).toEqual([shop]);
  await act("Update", [other]);
  expect(authorizedStores(ctx.s, "Shipping employee", target)).toEqual([other]);
  await expect(act("Update", [other], "Administrator")).rejects.toThrow();
  await expect(act("Update", ["outside.myshopify.com"])).rejects.toThrow();
  await act("Revoke");
  expect(canSignIn(ctx.s, org, worker, target, 1)).toBe(false);
  await act("Deactivate");
  expect(ctx.s.members[target]).toBeUndefined();
  await act("Reactivate");
  expect((await staffDirectory(ctx)).map((x) => x.email)).toEqual([target]);
  expect(ctx.s.members[target]).toBe("Shipping employee");
  expect(ctx.s.audit[0]).toContain("Reactivate");
});
test.each(["Active", "Inactive", "Pending"] as const)(
  "administrator cannot target %s administrator, owner, self or identity alias",
  async (status) => {
    setup("Administrator");
    await begin();

    const ctx = await context(),
      peer = "peer@example.invalid",
      owner = "owner@example.invalid";
    ctx.s.staff![peer] = { ...ctx.s.staff![email], uid: worker, status };
    if (status === "Active") {
      ctx.s.members[peer] = "Administrator";
      ctx.s.identities[peer] = worker;
    }
    ctx.s.members[owner] = "Owner";
    ctx.s.identities[owner] = org;
    const snapshot = structuredClone(ctx.s);
    const act = (
      target: string,
      Operation: string,
      Role = "Shipping employee",
    ) =>
      manageMember(ctx, {
        action: "member",
        email: target,
        version: ctx.version(),
        assigned: [shop],
        fields: { Operation, Role, Name: "Test" },
      });
    for (const target of [peer, owner, email, email.toUpperCase()]) {
      for (const task of [
        "Assign",
        "Invite",
        "Resend",
        "Revoke",
        "Deactivate",
        "Reactivate",
        "Update",
      ])
        await expect(act(target, task)).rejects.toThrow();
    }
    for (const role of ["Administrator", "Owner"])
      await expect(
        act("new@example.invalid", "Invite", role),
      ).rejects.toThrow();
    await expect(act("alias@example.invalid", "Assign")).rejects.toThrow();
    expect(ctx.s).toEqual(snapshot);
    expect(auth.admin.generateLink).not.toHaveBeenCalled();
    expect(await staffDirectory(ctx)).toEqual([]);
  },
);
test("Owner may still issue an Administrator invitation", async () => {
  await begin();

  const ctx = await context();
  await manageMember(ctx, {
    action: "member",
    email: "manager@example.invalid",
    version: ctx.version(),
    fields: { Operation: "Invite", Role: "Administrator", Name: "Manager" },
  });
  expect(ctx.s.staff?.["manager@example.invalid"]?.role).toBe("Administrator");
});
