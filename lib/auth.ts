import { createHash } from "node:crypto";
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
  organizations,
  requireWorkspace,
  throttle,
  workspace,
} from "./session";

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
  invitation?: string;
  org?: string;
  fields: Fields;
  assigned?: string[];
  version?: number;
};
const denied =
  "Authentication failed. Check your sign-in details or contact the workspace owner.";
const pendingKeys = ["pending", "pendingAccess", "pendingRefresh"];
const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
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
  requireWorkspace();
  const { auth } = db(false);
  const result = await auth.setSession({
    access_token: await get("access"),
    refresh_token: await get("refresh"),
  });
  if (
    result.error ||
    result.data.user?.id !== ctx.s.identities[ctx.email] ||
    !result.data.session ||
    claims(result.data.session.access_token).sid !== ctx.guard?.sid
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

// The fragment never travels in an HTTP URL. Match the server-side digest
// before redeeming the one-time Supabase grant. A stale revision cannot grant access.
async function activate(input: AuthInput) {
  const { org, invitation, password } = input;
  validatePassword(password);
  if (
    !org ||
    !z.uuid().safeParse(org).success ||
    (process.env.SHIPFLOW_ORG_ID && org !== process.env.SHIPFLOW_ORG_ID) ||
    !invitation ||
    !/^[a-zA-Z0-9_-]{32,256}$/.test(invitation)
  )
    fail(denied);
  const { state: s, revision } = await workspace(org);
  const hash = digest(invitation);
  const entry = Object.entries(s.staff ?? {}).find(
    ([, v]) => v.inviteDigest === hash,
  );
  if (!entry) fail(denied);
  const [email, pending] = entry;
  if (
    pending.status !== "Pending" ||
    !(pending.expiresAt && pending.expiresAt > Date.now()) ||
    s.members[email] ||
    s.identities[email] ||
    pending.uid === org ||
    !["Administrator", "Shipping employee"].includes(pending.role)
  )
    fail(denied);
  await throttle(email, "auth");
  const { auth } = db(false);
  const verified = await auth.verifyOtp({
    token_hash: invitation,
    type: "invite",
  });
  if (verified.error || !verified.data.session) fail(denied);
  const current = await auth.getUser(verified.data.session.access_token);
  const uid = pending.uid;
  if (
    current.error ||
    !current.data.user?.email_confirmed_at ||
    current.data.user.id !== uid ||
    current.data.user.email?.toLowerCase() !== email
  )
    fail(denied);
  if ((await auth.updateUser({ password })).error)
    fail("Password setup failed. Contact your administrator.");
  if ((await auth.signOut({ scope: "global" })).error) fail(denied);
  delete pending.inviteDigest;
  delete pending.expiresAt;
  pending.status = "Active";
  pending.acceptedAt = new Date().toISOString();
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
export async function authenticate(input: AuthInput) {
  if (demo) fail("Access is invitation only.");
  requireWorkspace();
  const { action, email, password, code } = input;
  if (action === "activate") {
    await activate(input);
    return { url: "/login" };
  }
  if (action === "forgot") {
    if (!email) fail(denied);
    await throttle(email, "auth");
    const { auth } = db(false, true);
    const result = await auth.resetPasswordForEmail(email, {
      redirectTo: base + "/forgot",
    });
    if (result.error) securityEvent("auth.failed");
    return {
      message:
        "If your account is eligible, check your email for a password reset link.",
    };
  }
  if (action === "recover") {
    validatePassword(password);
    if (!code || !(await get("verifier"))) fail(denied);
    const { auth } = db(false, true);
    const result = await auth.exchangeCodeForSession(code);
    if (result.error || !result.data.session) fail(denied);
    const current = await auth.getUser(result.data.session.access_token);
    const user = current.data.user;
    if (current.error || !user?.email_confirmed_at || !user.email) fail(denied);
    await workspaceAccess(user.id, user.email.toLowerCase(), Date.now());
    if ((await auth.updateUser({ password })).error)
      fail("Password reset failed. Request a new link.");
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
    if ((await auth.signOut({ scope: "global" })).error)
      fail("Password changed. Ask the owner to confirm session revocation.");
    return { url: "/login" };
  }
  if (action !== "login" || !email || !password) fail(denied);
  await throttle(email, "auth");
  const start = Date.now();
  const { auth } = db(false);
  const result = await auth.signInWithPassword({ email, password });
  const session = result.data.session;
  if (result.error || !session) fail(denied);
  const current = await auth.getUser(session.access_token);
  const user = current.data.user;
  if (
    current.error ||
    !user?.email_confirmed_at ||
    user.email?.toLowerCase() !== email
  )
    fail(denied);
  const uid = user.id,
    { sid } = claims(session.access_token);
  if (cloud) {
    const active = await db().rpc("shipflow_session", { staff_id: uid, sid });
    if (active.error || active.data !== true) fail(denied);
  }
  const org = await workspaceAccess(uid, email, start);
  await issueSession(
    { uid, sid, email, start, remember: input.remember === true },
    session.access_token,
    session.refresh_token,
    org,
  );
  await clear([...pendingKeys, "shop", "oauth", "verifier"]);
  return { url: "/dashboard" };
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
      "Cancel",
      "Resend",
      "Assign",
      "Update",
      "Deactivate",
      "Reactivate",
      "Revoke",
    ].includes(task)
  )
    fail("Choose an employee action.");
  if (task === "Cancel") {
    if (previous?.status !== "Pending")
      fail("Only pending invitations can be revoked.");
    previous.status = "Revoked";
    previous.revokedAt = Date.now();
    delete previous.inviteDigest;
    delete previous.expiresAt;
    await ctx.save("revoked invitation " + email);
    return { message: "Invitation revoked." };
  }
  if (task === "Deactivate" || task === "Revoke") {
    if (previous?.status !== "Active")
      fail("Verify and assign this employee first.");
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
  let grant: string | undefined;
  if (task === "Invite" || task === "Resend") {
    if (
      task === "Resend" &&
      previous?.status !== "Pending" &&
      previous?.status !== "Revoked"
    )
      fail("Only pending invitations may be resent.");
    if ((previous && task !== "Resend") || s.members[email])
      fail("An invitation or membership already exists.");
    const invitation = await service.auth.admin.generateLink({
      type: "invite",
      email,
    });
    if (
      invitation.error ||
      !invitation.data.user ||
      !invitation.data.properties?.hashed_token ||
      invitation.data.user.email?.toLowerCase() !== email ||
      (previous && previous.uid !== invitation.data.user.id) ||
      invitation.data.user.email_confirmed_at
    )
      fail(
        "Unable to generate an invitation. Check whether this email already has an account.",
      );
    grant = invitation.data.properties.hashed_token;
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
    ...(previous?.acceptedAt ? { acceptedAt: previous.acceptedAt } : {}),
    ...(grant
      ? { inviteDigest: digest(grant), expiresAt: Date.now() + 3600000 }
      : {}),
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
  if (grant)
    return {
      invitation:
        base +
        "/register#" +
        new URLSearchParams({ org: ctx.id, invitation: grant }).toString(),
      message:
        "Copy this private invitation now. It expires in one hour or sooner if Supabase expires it.",
    };
  return { message: "Employee permissions saved. Sign-in required." };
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
            expiresAt: x?.expiresAt,
            acceptedAt: x?.acceptedAt,
          };
        }),
      )),
    );
  }
  return results;
}
