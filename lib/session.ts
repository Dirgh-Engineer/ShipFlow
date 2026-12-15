import { cookies, headers } from "next/headers";
import { canSignIn } from "./authz";
import { createClient } from "@supabase/supabase-js";
import { initial, State, columns } from "./model";
import { createHash } from "crypto";
import { scopeValid, seal, unseal } from "./shop";
import { expireSnapshot, secureOrigin, securityEvent } from "./privacy";
const e = process.env;
export const base = e.APP_URL || "http://localhost:3000";
if (
  !secureOrigin(base) ||
  (e.SUPABASE_URL && !secureOrigin(e.SUPABASE_URL.replace(/\/$/, "")))
)
  throw Error("Use HTTPS for non-loopback URLs.");
const serverKey = e.SUPABASE_SECRET_KEY || e.SUPABASE_SERVICE_ROLE_KEY;
export const demo =
  !base.startsWith("https:") &&
  e.SHIPFLOW_DEMO === "true" &&
  !e.SUPABASE_URL &&
  !serverKey &&
  !e.SUPABASE_PUBLISHABLE_KEY;
export const shopifyReady = Boolean(
  e.SHOPIFY_CLIENT_ID &&
  e.SHOPIFY_CLIENT_SECRET &&
  scopeValid() &&
  e.TOKEN_KEY &&
  Buffer.from(e.TOKEN_KEY, "base64").length === 32,
);
export const db = (service = true, pkce = false) =>
  createClient(
    e.SUPABASE_URL!,
    service ? serverKey! : e.SUPABASE_PUBLISHABLE_KEY!,
    {
      auth: {
        persistSession: pkce,
        ...(pkce
          ? {
              storage: {
                getItem: async (k: string) =>
                  k.endsWith("-code-verifier")
                    ? (await get("verifier")) || null
                    : null,
                setItem: async (k: string, v: string) => {
                  if (k.endsWith("-code-verifier"))
                    await cookie("verifier", v, 3600);
                },
                removeItem: async (k: string) => {
                  if (k.endsWith("-code-verifier"))
                    await cookie("verifier", "", 0);
                },
              },
            }
          : {}),
        autoRefreshToken: false,
        flowType: "pkce",
      },
    },
  );
export function fail(message: string): never {
  throw new PublicError(message);
}
export class PublicError extends Error {}
export async function cookie(
  k: string,
  v: string,
  age: number | null = 604800,
) {
  (await cookies()).set(k, v, {
    httpOnly: true,
    sameSite: "lax",
    secure: base.startsWith("https:"),
    ...(age === null ? {} : { maxAge: age }),
    path: "/",
  });
}
export async function get(k: string) {
  return (await cookies()).get(k)?.value || "";
}
type Row = { state: State; revision: number };
const g = globalThis as typeof globalThis & {
  sessions?: Map<string, Row>;
  rates?: Map<string, number>;
};
const sessions = (g.sessions ??= new Map()),
  rates = (g.rates ??= new Map());
export async function limit(req: Request) {
  const k = createHash("sha256")
    .update(
      (cloud && req.headers.get("x-shipflow-email")) ||
        req.headers.get("cf-connecting-ip") ||
        req.headers.get("x-real-ip") ||
        req.headers.get("x-forwarded-for") ||
        "local",
    )
    .digest("hex");
  if (demo) {
    const id = k + Math.floor(Date.now() / 60000);
    rates.set(id, (rates.get(id) || 0) + 1);
    if (rates.get(id)! <= 60) return;
  } else {
    const { data, error } = await db().rpc("take_request", { k });
    if (error)
      fail(
        "Workspace database unavailable. Check Supabase connectivity and permissions.",
      );
    if (data) return;
  }
  securityEvent("request.limited");
  fail("Too many requests. Try again in a minute.");
}
export const cloud = base.startsWith("https:");
export const sessionSeconds = 30 * 86400;
export type Guard = {
  uid: string;
  sid: string;
  email: string;
  start: number;
  factor: string;
  remember: boolean;
  verifiedAt: number;
};
const binding = "shipflow-session-v2";
function readGuard(value: string): Guard {
  try {
    const g: Guard = unseal(value, binding);
    const now = Date.now();
    if (
      typeof g.remember === "boolean" &&
      Number.isSafeInteger(g.start) &&
      Number.isSafeInteger(g.verifiedAt) &&
      g.start <= g.verifiedAt &&
      g.verifiedAt <= now &&
      now - g.start < sessionSeconds * 1000
    )
      return g;
  } catch {}
  fail("Sign in required");
}
export async function issueSession(
  guard: Guard,
  access: string,
  refresh: string,
  org: string,
) {
  const remaining = Math.floor(
    (guard.start + sessionSeconds * 1000 - Date.now()) / 1000,
  );
  if (remaining <= 0 || !access || !refresh) fail("Sign in required");
  const age = guard.remember ? remaining : null;
  await cookie("sessionGuard", seal(guard, binding), age);
  await cookie("access", access, age);
  await cookie("refresh", refresh, age);
  await cookie("tenant", org, age);
}
export async function requireIdentity(email: string) {
  if (
    cloud &&
    (!process.env.SHIPFLOW_ORG_ID ||
      (await headers()).get("x-shipflow-email")?.toLowerCase() !==
        email.toLowerCase())
  )
    fail("Access denied");
}
export async function throttle(identity: string, kind: "auth" | "export") {
  if (demo) return;
  const k = createHash("sha256")
    .update(kind + "|" + identity)
    .digest("hex");
  const result = cloud
    ? await db().rpc("shipflow_burst", { bucket_key: k })
    : await db().rpc("take_request", { k });
  if (result.error || !result.data) {
    securityEvent("request.limited");
    fail(
      "Too many requests or authentication service unavailable. Try again later.",
    );
  }
}
export function claims(token: string) {
  // Use only after Supabase getUser verified this exact access token.
  const body = JSON.parse(
    Buffer.from(token.split(".")[1], "base64url").toString(),
  ) as { session_id?: string; aal?: string };
  if (!body.session_id) fail("Sign in required");
  return { sid: body.session_id, aal: body.aal };
}
export function validateGuard(
  token: string,
  guard: string,
  user: {
    id: string;
    email?: string;
    factors?: { id: string; factor_type: string; status: string }[];
  },
) {
  try {
    const { sid, aal } = claims(token);
    const a = readGuard(guard);
    if (
      aal === "aal2" &&
      a.sid === sid &&
      a.uid === user.id &&
      user.email?.toLowerCase() === a.email &&
      Number.isFinite(a.start) &&
      a.start <= Date.now() &&
      Date.now() - a.start < sessionSeconds * 1000 &&
      user.factors?.some(
        (f) =>
          f.factor_type === "totp" &&
          f.status === "verified" &&
          f.id === a.factor,
      )
    )
      return a;
  } catch {}
  fail("Sign in required");
}
export async function organizations(uid: string, email: string) {
  const result = await db()
    .from("memberships")
    .select("org")
    .eq("email", email)
    .eq("user_id", uid)
    .throwOnError();
  const scoped = process.env.SHIPFLOW_ORG_ID;
  return (result.data as { org: string }[])
    .map((m) => m.org)
    .filter((org) => !scoped || org === scoped);
}
export async function workspace(id: string) {
  const result = await db()
    .from("organizations")
    .select("state,revision")
    .eq("id", id)
    .single()
    .throwOnError();
  return result.data as Row;
}
// A review writes an access audit entry. Such writes must not invalidate an
// unrelated edit, but every non-audit change still participates in CAS.
export function businessVersion(s: State) {
  return parseInt(
    createHash("sha256")
      .update(
        JSON.stringify({ ...s, audit: undefined }, (_, v) =>
          v && typeof v === "object" && !Array.isArray(v)
            ? Object.fromEntries(
                Object.keys(v)
                  .sort()
                  .map((k) => [k, v[k]]),
              )
            : v,
        ),
      )
      .digest("hex")
      .slice(0, 13),
    16,
  );
}
export async function context(requested?: string) {
  let guard: Guard | undefined;
  let oauthBinding = "",
    id = await get("tenant"),
    email = "alex@example.com",
    row: Row,
    orgs: string[] = [];
  if (demo) {
    if (!sessions.has(id)) {
      id = crypto.randomUUID();
      const state = initial(true);
      state.members[email] = "Owner";
      sessions.set(id, { state, revision: 0 });
      await cookie("tenant", id);
    }
    row = structuredClone(sessions.get(id)!);
  } else {
    const signed = await get("sessionGuard");
    readGuard(signed); // Reject expired or forged guards before rotating tokens.
    const client = db(false);
    const access_token = await get("access"),
      refresh_token = await get("refresh");
    // Supabase setSession exchanges expired JWTs for a rotated token pair.
    const { data } = await client.auth.setSession({
      access_token,
      refresh_token,
    });
    if (!data.session || !data.user?.email_confirmed_at || !data.user.email)
      fail("Sign in required");
    const verified = await client.auth.getUser(data.session.access_token);
    if (
      verified.error ||
      !verified.data.user.email_confirmed_at ||
      !verified.data.user.email
    )
      fail("Sign in required");
    email = verified.data.user.email.toLowerCase();
    await requireIdentity(email);
    const uid = verified.data.user.id;
    guard = validateGuard(
      data.session.access_token,
      signed,
      verified.data.user,
    );
    const { sid: sessionId, start } = guard;
    if (cloud) {
      const r = await db().rpc("shipflow_session", {
        staff_id: uid,
        sid: sessionId,
      });
      if (r.error || r.data !== true) fail("Sign in required");
    }
    orgs = await organizations(uid, email);
    id =
      requested ||
      (orgs.includes(id) ? id : orgs.includes(uid) ? uid : orgs[0]);
    if (!id || !orgs.includes(id)) fail("Access denied");
    row = await workspace(id);
    if (!canSignIn(row.state, id, uid, email, start)) fail("Access denied");
    if (
      access_token !== data.session.access_token ||
      refresh_token !== data.session.refresh_token
    )
      await issueSession(
        guard,
        data.session.access_token,
        data.session.refresh_token,
        id,
      );
    else if (id !== (await get("tenant")))
      await cookie(
        "tenant",
        id,
        guard.remember
          ? Math.floor((start + sessionSeconds * 1000 - Date.now()) / 1000)
          : null,
      );
    oauthBinding = ["shopify-oauth", id, uid, sessionId].join(":");
  }
  const s = row.state,
    role = s.members[email];
  let baseline = businessVersion(s);
  if (
    !demo &&
    process.env.SHIPFLOW_RETENTION_ENABLED === "true" &&
    expireSnapshot(s, id)
  )
    await save("retention cleanup");
  for (const t of s.templates)
    if (!t.data && t.name === "Demo shipping sheet") {
      t.map = columns;
      t.headers = columns;
    }
  async function save(event: string) {
    s.audit = [
      new Date().toISOString() + " " + email + " " + event,
      ...s.audit,
    ].slice(0, 200);
    if (Buffer.byteLength(JSON.stringify(s)) > 12000000)
      fail("Workspace storage limit reached. Contact support.");
    const next = { state: s, revision: row.revision + 1 };
    if (demo) {
      if (sessions.get(id)?.revision !== row.revision)
        fail("Workspace changed. Refresh and retry.");
      sessions.set(id, structuredClone(next));
    } else {
      const client = db();
      for (let attempt = 0; ; attempt++) {
        const res = await client
          .from("organizations")
          .update({ ...next, revision: row.revision + 1 })
          .eq("id", id)
          .eq("revision", row.revision)
          .select("id");
        if (res.error) {
          const code = /^[A-Z0-9]{5}$/.test(res.error.code)
            ? res.error.code
            : "unknown";
          console.warn(
            JSON.stringify({ event: "workspace.save.failed", code }),
          );
          if (code === "23505")
            fail(
              "A unique record already exists. Check for duplicate profiles, orders or a store linked to another workspace.",
            );
          fail(
            "Database save failed. Contact the owner with error code " +
              code +
              ".",
          );
        }
        if (res.data?.length) break;
        if (attempt >= 3) fail("Workspace is busy. Refresh before retrying.");
        const latest = await client
          .from("organizations")
          .select("state,revision")
          .eq("id", id)
          .single()
          .throwOnError();
        const current = latest.data as Row;
        if (businessVersion(current.state) !== baseline)
          fail("Workspace changed. Refresh before continuing.");
        row.revision = current.revision;
        s.audit = [s.audit[0], ...current.state.audit].slice(0, 200);
      }
    }
    row.revision++;
    baseline = businessVersion(s);
  }
  return {
    id,
    email,
    s,
    role,
    save,
    orgs,
    oauthBinding,
    guard,
    version: () => businessVersion(s),
  };
}
