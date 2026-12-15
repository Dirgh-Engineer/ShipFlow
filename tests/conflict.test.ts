import { test, expect, vi } from "vitest";
import { initial, type State } from "../lib/model";
import { context } from "../lib/session";
import { seal } from "../lib/shop";
import { randomBytes } from "node:crypto";
vi.stubEnv("TOKEN_KEY", randomBytes(32).toString("base64"));
const sid = crypto.randomUUID(),
  factor = crypto.randomUUID();
const email = "qa@example.invalid",
  uid = crypto.randomUUID();
const user = {
  email,
  id: uid,
  email_confirmed_at: "verified",
  factors: [{ id: factor, status: "verified", factor_type: "totp" }],
};
const access_token =
  "x." +
  Buffer.from(JSON.stringify({ session_id: sid, aal: "aal2" })).toString(
    "base64url",
  ) +
  ".x";
const row = { state: initial(false), revision: 0 };
row.state.members[email] = "Owner";
row.state.identities[email] = uid;
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (k: string) =>
      k === "sessionGuard"
        ? {
            value: seal(
              {
                sid,
                factor,
                email,
                uid,
                start: Date.now(),
                verifiedAt: Date.now(),
                remember: false,
              },
              "shipflow-session-v2",
            ),
          }
        : undefined,
    set: () => {},
  }),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: {
      setSession: async () => ({
        data: {
          user,
          session: { access_token, refresh_token: crypto.randomUUID() },
        },
      }),
      getUser: async () => ({ data: { user } }),
    },
    from: (table: string) => {
      let version: number,
        change: { state: State; revision: number } | undefined;
      const query = {
        eq: (field: string, x: number) => {
          if (field === "revision") version = x;
          return query;
        },
        upsert: () => query,
        single: () => query,
        throwOnError: async () => ({
          data: table === "memberships" ? [{ org: uid }] : structuredClone(row),
        }),
        update: (next: typeof row) => {
          change = next;
          return query;
        },
        select: () => {
          if (!change) return query;
          if (version !== row.revision) return { data: [] };
          Object.assign(row, structuredClone(change));
          return { data: [{ id: uid }] };
        },
      };
      return query;
    },
  }),
}));
test("concurrent reads retain both audits while competing edits fail closed", async () => {
  const [a, b, c] = await Promise.all([context(), context(), context()]);
  const version = a.version();
  await a.save("access requested orders");
  await b.save("access requested history");
  expect(row.state.audit).toHaveLength(2);
  expect(b.version()).toBe(version);
  c.s.packages.push({ Name: "New" });
  await c.save("package profile");
  expect(row.state.audit).toHaveLength(3);
  expect(c.version()).not.toBe(version);
  b.s.members[email] = "Viewer";
  await expect(b.save("stale edit")).rejects.toThrow("Workspace changed");
  expect(row.state.members[email]).toBe("Owner");
  expect(row.state.packages).toHaveLength(1);
});
