import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  base,
  claims,
  cloud,
  context,
  cookie,
  db,
  demo,
  fail,
  get,
  issueSession,
  validateGuard,
  organizations,
  requireIdentity,
  throttle,
  workspace,
} from "./session";
import { seal, unseal } from "./shop";
import { strongPassword, passwordHint, securityEvent } from "./privacy";
import {
  canSignIn,
  mayManageStaff,
  type EmployeeSummary,
  type StaffRecord,
} from "./authz";
import type { Fields } from "./model";

type Context = Awaited<ReturnType<typeof context>>;
type AuthInput = {
  action: string;
  remember?: boolean;
  email?: string;
  password?: string;
  code?: string;
  fields: Fields;
  assigned?: string[];
  version?: number;
};
const denied =
  "Authentication failed. Check your sign-in details or contact the workspace owner.";
const pendingKeys = ["pending", "pendingAccess", "pendingRefresh"];
const challengeLife = 5 * 60;
type Pending = {
  uid: string;
  sid: string;
  email: string;
  factor: string;
  start: number;
  remember: boolean;
  recovery: boolean;
  org: string;
};
const challengeBinding = "shipflow-challenge-v1";
async function clear(keys: string[]) {
  for (const k of keys) await cookie(k, "", 0);
}
function validatePassword(password?: string): asserts password is string {
  if (!password || !strongPassword(password)) fail(passwordHint);
}

export async function logout() {
  const access = await get("access"),
    refresh = await get("refresh");
  await clear([
    ...pendingKeys,
    "access",
    "refresh",
    "sessionGuard",
    "tenant",
    "shop",
    "oauth",
    "verifier",
  ]);
  if (access && !demo) {
    try {
      // A remembered browser can log out long after its last access JWT expired.
      const { data } = await db(false).auth.setSession({
        access_token: access,
        refresh_token: refresh,
      });
      if (!data.session) throw Error();
      const result = await db().auth.admin.signOut(
        data.session.access_token,
        "local",
      );
      if (result.error && result.error.status !== 404) throw Error();
    } catch {
      fail("Browser signed out. Session revocation could not be confirmed.");
    }
  }
  return { url: "/login" };
}

export async function changePassword(ctx: Context, password: string) {
  validatePassword(password);
  if (demo) fail("Unavailable in demo mode.");
  await requireIdentity(ctx.email);
  const { auth } = db(false);
  const result = await auth.setSession({
    access_token: await get("access"),
    refresh_token: await get("refresh"),
  });
  if (
    result.error ||
    result.data.user?.id !== ctx.s.identities[ctx.email] ||
    !result.data.session ||
    claims(result.data.session.access_token).aal !== "aal2"
  )
    fail(denied);
  if ((await auth.updateUser({ password })).error)
    fail(
      "Password update failed. Sign in again and check your password policy.",
    );
  await clear([
    ...pendingKeys,
    "access",
    "refresh",
    "sessionGuard",
    "tenant",
    "shop",
    "oauth",
  ]);
  if ((await auth.signOut({ scope: "global" })).error)
    fail(
      "Password changed. Ask the owner to confirm other sessions were revoked.",
    );
  await ctx.save("account password changed");
}

// Only called after the invite OTP has verified the exact Supabase identity.
// User-editable metadata is a routing hint, never evidence of membership.
async function activate(
  org: string,
  uid: string,
  email: string,
  prepare: () => Promise<void>,
) {
  if (
    !z.uuid().safeParse(org).success ||
    (process.env.SHIPFLOW_ORG_ID && process.env.SHIPFLOW_ORG_ID !== org)
  )
    fail(denied);
  const { state: s, revision } = await workspace(org);
  const pending = s.staff?.[email];
  if (
    !pending ||
    pending.status !== "Pending" ||
    pending.uid !== uid ||
    s.members[email] ||
    s.identities[email] ||
    !["Administrator", "Shipping employee"].includes(pending.role)
  )
    fail(denied);
  await prepare();
  pending.status = "Active";
  s.identities[email] = uid;
  s.members[email] = pending.role;
  s.audit = [
    new Date().toISOString() + " " + email + " invitation activated",
    ...s.audit,
  ].slice(0, 200);
  const saved = await db()
    .from("organizations")
    .update({ state: s, revision: revision + 1 })
    .eq("id", org)
    .eq("revision", revision)
    .select("id");
  if (saved.error || !saved.data?.length)
    fail(
      "Activation could not be recorded. Ask your owner to review the invitation.",
    );
}

async function workspaceAccess(
  uid: string,
  email: string,
  start: number,
  preferred?: string,
) {
  const orgs = await organizations(uid, email);
  const org = preferred || (orgs.includes(uid) ? uid : orgs[0]);
  if (!org || !orgs.includes(org)) fail(denied);
  const { state } = await workspace(org);
  if (!canSignIn(state, org, uid, email, start)) fail(denied);
  return org;
}
async function challenge(input: AuthInput) {
  let pending: Pending;
  try {
    pending = unseal(await get("pending"), challengeBinding);
  } catch {
    fail(denied);
  }
  const { start, sid, uid, factor, email, org, recovery } = pending;
  if (
    !Number.isFinite(start) ||
    Date.now() < start ||
    Date.now() - start > challengeLife * 1000 ||
    !/^\d{6}$/.test(input.code || "")
  )
    fail(denied);
  await requireIdentity(email);
  await throttle(email, "auth");
  const { auth } = db(false);
  const session = await auth.setSession({
    access_token: await get("pendingAccess"),
    refresh_token: await get("pendingRefresh"),
  });
  if (
    !session.data.session ||
    session.data.user?.id !== uid ||
    claims(session.data.session.access_token).sid !== sid
  )
    fail(denied);
  await workspaceAccess(uid, email, start, org);
  if (recovery) validatePassword(input.password);
  // An abandoned first-factor enrollment must not become a spare factor after
  // another tab has finished enrolling the account.
  const factors = await auth.mfa.listFactors();
  if (
    factors.error ||
    !factors.data ||
    (factors.data.all.some((f) => f.status === "verified") &&
      !factors.data.totp.some(
        (f) => f.status === "verified" && f.id === factor,
      ))
  )
    fail(denied);
  const result = await auth.mfa.challengeAndVerify({
    factorId: factor,
    code: input.code!,
  });
  if (result.error || !result.data)
    fail("Code rejected. Try a current authenticator code or restart sign-in.");
  const { access_token: access, refresh_token: refresh } = result.data;
  const current = await auth.getUser(access);
  const user = current.data.user;
  if (
    current.error ||
    !user?.email_confirmed_at ||
    user.id !== uid ||
    user.email?.toLowerCase() !== email ||
    !user.factors?.some(
      (f) =>
        f.id === factor && f.status === "verified" && f.factor_type === "totp",
    )
  )
    fail(denied);
  const verified = claims(access);
  if (verified.aal !== "aal2" || verified.sid !== sid) fail(denied);
  if (cloud) {
    const active = await db().rpc("shipflow_session", { staff_id: uid, sid });
    if (active.error || active.data !== true) fail(denied);
  }
  await clear(pendingKeys);
  if (recovery) {
    validatePassword(input.password);
    if ((await auth.updateUser({ password: input.password })).error)
      fail("Reset could not be completed. Request a new code.");
    await clear([
      "access",
      "refresh",
      "sessionGuard",
      "tenant",
      "shop",
      "oauth",
    ]);
    if ((await auth.signOut({ scope: "global" })).error)
      fail("Password changed. Ask the owner to confirm session revocation.");
    return { url: "/login" };
  }
  await issueSession(
    {
      sid,
      uid,
      email,
      start,
      factor,
      remember: pending.remember === true,
      verifiedAt: Date.now(),
    },
    access,
    refresh,
    org,
  );
  await clear(["shop", "oauth"]);
  return { url: "/dashboard" };
}
export async function authenticate(input: AuthInput) {
  if (demo || input.action === "register" || input.action === "enroll")
    fail("Access is invitation only.");
  if (input.action === "mfa") return challenge(input);
  const { email, password, code, action } = input;
  if (!email) fail(denied);
  await requireIdentity(email);
  await throttle(email, "auth");
  const { auth } = db(false);
  if (action === "forgot") {
    await auth.resetPasswordForEmail(email, { redirectTo: base + "/forgot" });
    return {
      message:
        "If your account is eligible, a recovery code will arrive by email.",
    };
  }
  if (!["login", "recover", "activate"].includes(action)) fail(denied);
  if (action === "activate") validatePassword(password);
  if (action === "login" && (!password || !strongPassword(password)))
    fail(denied);
  if (action !== "login" && !/^\d{6,10}$/.test(code ?? "")) fail(denied);
  const start = Date.now();
  const signin =
    action === "login"
      ? await auth.signInWithPassword({ email, password: password! })
      : await auth.verifyOtp({
          email,
          token: code!,
          type: action === "activate" ? "invite" : "recovery",
        });
  if (signin.error || !signin.data.session) fail(denied);
  const session = signin.data.session;
  const current = await auth.getUser(session.access_token);
  const user = current.data.user;
  if (
    current.error ||
    !user?.email_confirmed_at ||
    user.email?.toLowerCase() !== email
  )
    fail(denied);
  const uid = user.id;
  if (action === "activate") {
    await activate(
      String(user.user_metadata?.shipflow_org ?? ""),
      uid,
      email,
      async () => {
        if ((await auth.updateUser({ password: password! })).error)
          fail("Password setup failed. Contact the workspace owner.");
      },
    );
  }
  const org = await workspaceAccess(uid, email, start);
  const sid = claims(session.access_token).sid;
  const factors = await auth.mfa.listFactors();
  if (factors.error || !factors.data) fail(denied);
  let factor = factors.data.totp.find((f) => f.status === "verified")?.id;
  let qr: string | undefined;
  if (!factor) {
    if (factors.data.all.some((f) => f.status === "verified"))
      fail("Contact the owner for TOTP enrollment assistance.");
    // Supabase caps enrolled factors. Remove only abandoned, never-verified enrollment attempts made by this app.
    for (const f of factors.data.all)
      if (
        f.status === "unverified" &&
        f.factor_type === "totp" &&
        f.friendly_name?.startsWith("ShipFlow ") &&
        Date.now() - Date.parse(f.created_at) > challengeLife * 1000
      )
        await auth.mfa.unenroll({ factorId: f.id });
    const enroll = await auth.mfa.enroll({
      factorType: "totp",
      friendlyName: "ShipFlow " + randomUUID().slice(0, 8),
      issuer: "ShipFlow",
    });
    if (enroll.error || !enroll.data)
      fail(
        "Authenticator enrollment unavailable. Contact the workspace owner.",
      );
    factor = enroll.data.id;
    const svg = enroll.data.totp.qr_code;
    if (!svg.startsWith("data:image/svg+xml;utf-8,")) fail(denied);
    qr =
      "data:image/svg+xml;base64," +
      Buffer.from(svg.slice(svg.indexOf(",") + 1)).toString("base64");
  }
  const pending: Pending = {
    uid,
    sid,
    email,
    start,
    org,
    factor,
    remember: action === "login" && input.remember === true,
    recovery: action === "recover",
  };
  await clear(["access", "refresh", "sessionGuard", "oauth", "tenant", "shop"]);
  await cookie("pending", seal(pending, challengeBinding), challengeLife);
  await cookie("pendingAccess", session.access_token, challengeLife);
  await cookie("pendingRefresh", session.refresh_token, challengeLife);
  return { mfa: true, qr, recovery: pending.recovery };
}

export function freshMfa(ctx: Context) {
  const at = ctx.guard?.verifiedAt;
  return !!at && at <= Date.now() && Date.now() - at < challengeLife * 1000;
}

// Only called after context() verifies identity, AAL2, membership and session.
export async function reverify(ctx: Context, code: string) {
  const g = ctx.guard;
  if (!g || !/^\d{6}$/.test(code)) fail(denied);
  await throttle(ctx.email, "auth");
  const { auth } = db(false);
  const { data } = await auth.setSession({
    access_token: await get("access"),
    refresh_token: await get("refresh"),
  });
  if (
    !data.session ||
    data.user?.id !== g.uid ||
    claims(data.session.access_token).sid !== g.sid
  )
    fail(denied);
  const result = await auth.mfa.challengeAndVerify({
    factorId: g.factor,
    code,
  });
  if (result.error || !result.data)
    fail("Code rejected. Try a current authenticator code.");
  const { access_token, refresh_token } = result.data;
  const current = await auth.getUser(access_token);
  if (current.error || !current.data.user?.email_confirmed_at) fail(denied);
  const validated = validateGuard(
    access_token,
    await get("sessionGuard"),
    current.data.user,
  );
  if (validated.sid !== g.sid || validated.uid !== g.uid) fail(denied);
  if (cloud) {
    const active = await db().rpc("shipflow_session", {
      staff_id: g.uid,
      sid: g.sid,
    });
    if (active.error || active.data !== true) fail("Sign in required");
  }
  await workspaceAccess(g.uid, g.email, g.start, ctx.id);
  await issueSession(
    { ...g, verifiedAt: Date.now() },
    access_token,
    refresh_token,
    ctx.id,
  );
}

export async function manageMember(ctx: Context, a: AuthInput) {
  const { s, role } = ctx,
    email = a.email;
  if (
    !email ||
    !mayManageStaff(s, ctx.id, role, ctx.email, email, a.fields.Role) ||
    demo
  ) {
    securityEvent("access.denied");
    fail("Owner permission required.");
  }
  if (ctx.version() !== a.version)
    fail("Workspace changed. Refresh before continuing.");
  const previous = s.staff?.[email];
  const task = a.fields.Operation;
  if (
    ![
      "Invite",
      "Resend",
      "Assign",
      "Update",
      "Deactivate",
      "Reactivate",
      "Revoke",
    ].includes(task)
  )
    fail("Choose an employee action.");
  if (task === "Deactivate" || task === "Revoke") {
    if (!previous) fail("Verify and assign this employee first.");
    previous.revokedAt = Date.now();
    if (task === "Deactivate") {
      previous.status = "Inactive";
      delete s.members[email];
      delete s.identities[email];
    }
    await ctx.save(task + " staff " + email);
    return {
      message:
        task === "Deactivate"
          ? "Account deactivated."
          : "ShipFlow sessions revoked.",
    };
  }
  const name = a.fields.Name?.trim(),
    next = a.fields.Role;
  const stores = Array.from(new Set(a.assigned ?? []));
  if (
    !name ||
    name.length > 100 ||
    /[\u0000-\u001F]/.test(name) ||
    !(next === "Administrator" || next === "Shipping employee") ||
    stores.some((shop) => !Object.hasOwn(s.stores, shop)) ||
    (next === "Shipping employee" && !stores.length)
  )
    fail("Check name, role and assigned stores.");
  let uid = previous?.uid ?? "",
    created = previous?.created ?? new Date().toISOString();
  let status: StaffRecord["status"] = "Active";
  const service = db();
  if (task === "Invite" || task === "Resend") {
    if (task === "Resend" && previous?.status !== "Pending")
      fail("Only pending invitations may be resent.");
    if ((previous && task !== "Resend") || s.members[email])
      fail("An invitation or membership already exists.");
    const invitation = await service.auth.admin.inviteUserByEmail(email, {
      redirectTo: base + "/register",
      data: { shipflow_org: ctx.id },
    });
    if (
      invitation.error ||
      !invitation.data.user ||
      (previous && previous.uid !== invitation.data.user.id) ||
      invitation.data.user.email_confirmed_at
    )
      fail(
        "Invitation failed. Check SMTP and whether this account is already verified.",
      );
    uid = invitation.data.user.id;
    if (!mayManageStaff(s, ctx.id, role, ctx.email, email, next, uid))
      fail("Protected account. Access denied.");
    created = invitation.data.user.created_at;
    status = "Pending";
  } else {
    if (task === "Update" && previous?.status !== "Active")
      fail("Review this employee's status first.");
    if (task === "Reactivate" && previous?.status !== "Inactive")
      fail("This account is not inactive.");
    if (task === "Assign" && previous && previous.status !== "Pending")
      fail("Update or reactivate the existing employee.");
    const current = await service.rpc("verified_employee", { address: email });
    if (current.error || !current.data || (uid && uid !== current.data))
      fail(
        "This exact account must verify its email before access can be granted.",
      );
    uid = current.data;
    if (!mayManageStaff(s, ctx.id, role, ctx.email, email, next, uid))
      fail("Protected account. Access denied.");
    s.members[email] = next;
    s.identities[email] = uid;
  }
  (s.staff ??= {})[email] = {
    uid,
    created,
    name,
    status,
    role: next,
    stores: next === "Shipping employee" ? stores : [],
    revokedAt: Date.now(),
  };
  await ctx.save(
    [
      task,
      "staff",
      email,
      next,
      "stores",
      next === "Administrator" ? "all" : stores.join(","),
    ].join(" "),
  );
  return {
    message:
      task === "Invite" || task === "Resend"
        ? "Invitation sent."
        : "Employee permissions saved. Sign-in required.",
  };
}

export async function staffDirectory(ctx: Context): Promise<EmployeeSummary[]> {
  if (!["Owner", "Administrator"].includes(ctx.role)) fail("Access denied");
  const { s } = ctx;
  const emails = Array.from(
    new Set([...Object.keys(s.members), ...Object.keys(s.staff ?? {})]),
  ).filter(
    (email) =>
      ctx.role === "Owner" ||
      mayManageStaff(s, ctx.id, ctx.role, ctx.email, email),
  );
  const results: EmployeeSummary[] = [];
  for (let i = 0; i < emails.length; i += 5) {
    results.push(
      ...(await Promise.all(
        emails.slice(i, i + 5).map(async (email) => {
          const x = s.staff?.[email],
            uid = x?.uid ?? s.identities[email];
          const user =
            uid && !demo
              ? (await db().auth.admin.getUserById(uid)).data.user
              : null;
          return {
            email,
            name: x?.name || "",
            role: x?.role || s.members[email],
            stores: x?.stores || [],
            status:
              x?.status ??
              (s.members[email] === "Owner" ? "Active" : "Unassigned"),
            created: user?.created_at || x?.created || "",
            lastLogin: user?.last_sign_in_at || "",
          };
        }),
      )),
    );
  }
  return results;
}
