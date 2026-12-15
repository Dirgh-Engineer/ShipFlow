import { test, beforeEach, vi, expect, afterEach } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { initial } from "../lib/model";
import { authorizedStores, canSignIn } from "../lib/authz";
import {
  authenticate,
  freshMfa,
  reverify,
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
  factor = randomUUID(),
  shop = "test-a.myshopify.com",
  other = "test-b.myshopify.com";
const jar = new Map<string, string>();
const ages = new Map<string, number | undefined>();
let trustedEmail = account,
  serverSession = true;
const configured = () => ({
  ...initial(false),
  stores: { [shop]: "synthetic-a", [other]: "synthetic-b" },
});
let s: ReturnType<typeof configured>;
let uid: string,
  email: string,
  verified: boolean,
  visible: boolean,
  aal: string,
  rev: number;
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
  factors: verified
    ? [{ id: factor, factor_type: "totp", status: "verified" }]
    : [],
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
    inviteUserByEmail: vi.fn(async () => ({
      data: {
        user: {
          email_confirmed_at: null,
          id: worker,
          created_at: new Date().toISOString(),
        },
      },
    })),
    getUserById: vi.fn(async () => ({ data: { user: user() } })),
  },
  mfa: {
    listFactors: async () => ({
      data: { all: user().factors, totp: user().factors },
    }),
    enroll: vi.fn(async () => ({
      data: {
        id: factor,
        totp: { qr_code: "data:image/svg+xml;utf-8,<svg/>" },
      },
    })),
    challengeAndVerify: vi.fn(async ({ code }: { code: string }) => {
      if (code !== "123456") return { error: true };
      verified = true;
      return {
        data: { access_token: token(aal), refresh_token: randomUUID() },
      };
    }),
  },
};
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-shipflow-email": trustedEmail }),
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
      data:
        k === "verified_employee"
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
  verified = true;
  visible = true;
  aal = "aal2";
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
const complete = (code = "123456") =>
  authenticate({ action: "mfa", code, fields: {} });
for (const role of ["Owner", "Administrator", "Shipping employee"]) {
  test(
    role + " must verify TOTP before access and sees only authorized stores",
    async () => {
      setup(role);
      expect(await begin()).toMatchObject({ mfa: true });
      expect(jar.has("access")).toBe(false);
      await expect(context()).rejects.toThrow("Sign in required");
      await expect(complete("666666")).rejects.toThrow("Code rejected");
      expect(await complete()).toEqual({ url: "/dashboard" });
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
test("uninvited, weak-password and stale authentication are rejected", async () => {
  visible = false;
  await expect(begin()).rejects.toThrow("Authentication failed");
  await expect(
    authenticate({
      action: "register",
      email,
      password: password(),
      fields: {},
    }),
  ).rejects.toThrow("invitation only");
  await expect(
    authenticate({ action: "login", email, password: "123", fields: {} }),
  ).rejects.toThrow("Authentication failed");
  expect(auth.signInWithPassword).toHaveBeenCalledTimes(1);
  expect(auth.mfa.enroll).not.toHaveBeenCalled();
  expect(jar.has("access")).toBe(false);
});
test("first MFA enrollment, downgraded AAL, expired guard and wrong user", async () => {
  verified = false;
  const first = await begin();
  expect(first).toMatchObject({
    mfa: true,
    qr: expect.stringMatching(/^data:image\/svg\+xml;base64,/),
  });
  aal = "aal1";
  await expect(complete()).rejects.toThrow("Authentication failed");
  expect(jar.has("access")).toBe(false);
  for (const guard of [
    { start: Date.now() - 30 * 86400000, uid },
    { start: Date.now(), uid: worker },
  ]) {
    const value = seal(
      { ...guard, email, sid, factor, remember: true, verifiedAt: guard.start },
      "shipflow-session-v2",
    );
    expect(() => validateGuard(token("aal2"), value, user())).toThrow(
      "Sign in required",
    );
  }
});
test("only owner may invite administrators, and no one can reassign themselves", async () => {
  for (const role of ["Administrator", "Shipping employee", "Owner"]) {
    setup(role);
    await begin();
    await complete();
    const ctx = await context();
    await expect(
      manageMember(ctx, {
        action: "member",
        email: role === "Owner" ? email : "other@example.invalid",
        version: ctx.version(),
        fields: { Operation: "Invite", Role: "Administrator", Name: "Test" },
      }),
    ).rejects.toThrow("Owner permission");
  }
  expect(auth.admin.inviteUserByEmail).not.toHaveBeenCalled();
});
test("pending invitation binds exact verified identity and deactivation blocks access and future stale sessions", async () => {
  await begin();
  await complete();
  const owner = await context(),
    target = "invited@example.invalid";
  const operation = (op: string) =>
    manageMember(owner, {
      action: "member",
      email: target,
      version: owner.version(),
      assigned: [shop],
      fields: {
        Name: "Invited Person",
        Role: "Shipping employee",
        Operation: op,
      },
    });
  await operation("Invite");
  expect(owner.s.members[target]).toBeUndefined();
  expect(
    (await staffDirectory(owner)).find((r) => r.email === target)?.status,
  ).toBe("Pending");
  await logout();
  uid = worker;
  email = target;
  await new Promise((r) => setTimeout(r, 8));
  await authenticate({
    action: "activate",
    email,
    password: password(),
    code: "987654",
    fields: {},
  });
  expect(auth.verifyOtp).toHaveBeenCalledWith({
    email,
    token: "987654",
    type: "invite",
  });
  await complete();
  const staff = await context();
  expect(staff.role).toBe("Shipping employee");
  const oldStart = Date.now();
  owner.s.staff = structuredClone(s.staff);
  owner.s.identities = { ...s.identities };
  owner.s.members = { ...s.members };
  await operation("Revoke");
  await expect(context()).rejects.toThrow("Access denied");
  await operation("Deactivate");
  expect(s.members[target]).toBeUndefined();
  await expect(context()).rejects.toThrow("Access denied");
  await operation("Reactivate");
  expect(canSignIn(s, org, worker, email, oldStart)).toBe(false);
});
test("password changes require a live AAL2 context and invalidate cookies", async () => {
  await begin();
  await complete();
  const ctx = await context();
  await expect(changePassword(ctx, "bad")).rejects.toThrow("15 characters");
  await changePassword(ctx, password());
  expect(auth.signOut).toHaveBeenCalledWith({ scope: "global" });
  expect(jar.has("sessionGuard")).toBe(false);
});
test("recovery needs email OTP plus a live MFA challenge and never issues a login cookie", async () => {
  expect(
    await authenticate({
      action: "recover",
      email,
      code: "987654",
      fields: {},
    }),
  ).toMatchObject({ mfa: true, recovery: true });
  expect(auth.verifyOtp).toHaveBeenCalledWith({
    email,
    token: "987654",
    type: "recovery",
  });
  await expect(complete()).rejects.toThrow("15 characters");
  expect(auth.updateUser).not.toHaveBeenCalled();
  const result = await authenticate({
    action: "mfa",
    code: "123456",
    password: password(),
    fields: {},
  });
  expect(result).toEqual({ url: "/login" });
  expect(auth.signOut).toHaveBeenCalledWith({ scope: "global" });
  expect(jar.has("sessionGuard")).toBe(false);
});
test("invite metadata alone cannot authorize a user or set a password", async () => {
  uid = worker;
  email = "outsider@example.invalid";
  await expect(
    authenticate({
      action: "activate",
      email,
      code: "123456",
      password: password(),
      fields: {},
    }),
  ).rejects.toThrow("Authentication failed");
  expect(auth.updateUser).not.toHaveBeenCalled();
  expect(jar.has("sessionGuard")).toBe(false);
});
test("revocation during MFA prevents completing a pending login", async () => {
  setup("Shipping employee");
  await begin();
  s.staff![email].revokedAt = Date.now();
  await expect(complete()).rejects.toThrow("Authentication failed");
  expect(jar.has("sessionGuard")).toBe(false);
  expect(auth.mfa.challengeAndVerify).not.toHaveBeenCalled();
});
test("org pinning and unassigned legacy employees fail closed", async () => {
  vi.stubEnv("SHIPFLOW_ORG_ID", randomUUID());
  await expect(begin()).rejects.toThrow("Authentication failed");
  vi.stubEnv("SHIPFLOW_ORG_ID", org);
  setup("Shipping employee");
  delete s.staff;
  await expect(begin()).rejects.toThrow("Authentication failed");
  expect(authorizedStores(s, "Shipping employee", email)).toEqual([]);
});
test("private deployment requires matching edge identity, organization and active server session", async () => {
  vi.resetModules();
  vi.stubEnv("APP_URL", "https://shipflow.example.invalid");
  const api = await import("../lib/auth");
  const privateSession = await import("../lib/session");
  const login = () =>
    api.authenticate({
      action: "login",
      email,
      password: password(),
      fields: {},
    });
  await expect(login()).rejects.toThrow("Access denied");
  vi.stubEnv("SHIPFLOW_ORG_ID", org);
  trustedEmail = "outsider@example.invalid";
  await expect(login()).rejects.toThrow("Access denied");
  expect(auth.signInWithPassword).not.toHaveBeenCalled();
  trustedEmail = account;
  await login();
  await api.authenticate({ action: "mfa", code: "123456", fields: {} });
  expect((await privateSession.context()).role).toBe("Owner");
  trustedEmail = "outsider@example.invalid";
  await expect(privateSession.context()).rejects.toThrow("Access denied");
  trustedEmail = account;
  serverSession = false;
  await expect(privateSession.context()).rejects.toThrow("Sign in required");
  serverSession = true;
});
test("remember choice survives MFA, rotation and step-up without extending the absolute deadline", async () => {
  vi.useFakeTimers();
  const now = Date.now(),
    day = 86400000;
  await authenticate({
    action: "login",
    email,
    password: password(),
    remember: true,
    fields: {},
  });
  expect(jar.has("sessionGuard")).toBe(false);
  await complete();
  for (const key of ["access", "refresh", "sessionGuard", "tenant"])
    expect(ages.get(key)).toBe(2592000);
  expect(freshMfa(await context())).toBe(true);
  vi.setSystemTime(now + 29 * day);
  const rotated = randomUUID();
  const sessionSpy = vi.spyOn(auth, "setSession").mockResolvedValueOnce({
    data: {
      user: user(),
      session: { access_token: token("aal2"), refresh_token: rotated },
    },
  });
  const old = await context();
  expect(freshMfa(old)).toBe(false);
  expect(jar.get("refresh")).toBe(rotated);
  expect(ages.get("refresh")).toBe(86400);
  await expect(reverify(old, "000000")).rejects.toThrow("Code rejected");
  expect(freshMfa(await context())).toBe(false);
  await reverify(old, "123456");
  expect(freshMfa(await context())).toBe(true);
  expect(ages.get("sessionGuard")).toBe(86400);
  vi.setSystemTime(now + 29 * day + 300000);
  expect(freshMfa(await context())).toBe(false);
  vi.setSystemTime(now + 30 * day);
  sessionSpy.mockClear();
  await expect(context()).rejects.toThrow("Sign in required");
  expect(sessionSpy).not.toHaveBeenCalled();
  expect(s.stores).toEqual(configured().stores);
});
test("browser-only login cannot be upgraded by the MFA request or a later refresh", async () => {
  await begin();
  await authenticate({
    action: "mfa",
    code: "123456",
    remember: true,
    fields: {},
  });
  vi.spyOn(auth, "setSession").mockResolvedValueOnce(signin());
  await expect(context()).rejects.toThrow("Sign in required");
  for (const key of ["access", "refresh", "sessionGuard", "tenant"])
    expect(ages.get(key)).toBeUndefined();
  await logout();
  expect(auth.admin.signOut).toHaveBeenCalledWith(token("aal2"), "local");
  expect(jar.size).toBe(0);
});
test("invalid session seal cannot refresh tokens", async () => {
  await begin();
  await complete();
  jar.set("sessionGuard", "invalid");
  const spy = vi.spyOn(auth, "setSession");
  await expect(context()).rejects.toThrow("Sign in required");
  expect(spy).not.toHaveBeenCalled();
});
test("failed logout revocation still clears remembered cookies", async () => {
  await authenticate({
    action: "login",
    email,
    password: password(),
    remember: true,
    fields: {},
  });
  await complete();
  auth.admin.signOut.mockRejectedValueOnce(Error("offline"));
  await expect(logout()).rejects.toThrow("revocation could not be confirmed");
  expect(jar.size).toBe(0);
  await expect(context()).rejects.toThrow("Sign in required");
});
test("administrator manages an employee through invitation, verification, assignment, revocation and reactivation", async () => {
  setup("Administrator");
  await begin();
  await complete();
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
    await complete();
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
    expect(auth.admin.inviteUserByEmail).not.toHaveBeenCalled();
    expect(await staffDirectory(ctx)).toEqual([]);
  },
);
test("Owner may still issue an Administrator invitation", async () => {
  await begin();
  await complete();
  const ctx = await context();
  await manageMember(ctx, {
    action: "member",
    email: "manager@example.invalid",
    version: ctx.version(),
    fields: { Operation: "Invite", Role: "Administrator", Name: "Manager" },
  });
  expect(ctx.s.staff?.["manager@example.invalid"]?.role).toBe("Administrator");
});
