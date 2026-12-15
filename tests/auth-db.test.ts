import { test, expect } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { initial } from "../lib/model";
test("003 enforces role permissions, AAL2, active sessions and retry limits", async () => {
  const db = new PGlite(),
    id = randomUUID(),
    sid = randomUUID();
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create schema auth;
 create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz);
 create table auth.sessions(id uuid primary key,user_id uuid,created_at timestamptz,not_after timestamptz);
 create function auth.uid() returns uuid language sql as $$select '${id}'::uuid$$;
 create function auth.jwt() returns jsonb language sql as $$select jsonb_build_object('aal',current_setting('test.aal',true))$$;
 grant usage on schema auth to authenticated;
 insert into auth.users values ('${id}','qa@example.invalid',now(),null,null);
 insert into auth.sessions values ('${sid}','${id}',now(),null);`);
    await db.exec(readFileSync("supabase/migrations/001_shipflow.sql", "utf8"));
    const migration = readFileSync(
      "supabase/migrations/003_staff_security.sql",
      "utf8",
    );
    await db.exec(migration);
    await db.exec(migration);
    expect(
      (
        await db.query<{ result: string }>(
          readFileSync("supabase/verify_security.sql", "utf8"),
        )
      ).rows.map((r) => r.result),
    ).toEqual(Array(8).fill("PASS"));
    const s = initial(false);
    s.members["qa@example.invalid"] = "Owner";
    s.identities["qa@example.invalid"] = id;
    await db.query("insert into public.organizations(id,state) values($1,$2)", [
      id,
      JSON.stringify(s),
    ]);
    const active = () =>
      db.query("select public.shipflow_session($1,$2) as ok", [id, sid]);
    for (const role of ["anon", "authenticated"]) {
      await db.exec("set role " + role);
      await expect(active()).rejects.toThrow();
      await expect(
        db.query("select public.shipflow_burst('a')"),
      ).rejects.toThrow();
      if (role === "authenticated") {
        await db.exec("set test.aal='aal1'");
        expect(
          (await db.query("select * from public.memberships")).rows,
        ).toHaveLength(0);
        await db.exec("set test.aal='aal2'");
        expect(
          (await db.query("select * from public.memberships")).rows,
        ).toHaveLength(1);
      }
      await db.exec("reset role");
    }
    await db.exec("set role service_role");
    expect((await active()).rows).toEqual([{ ok: true }]);
    for (let i = 0; i < 9; i++)
      expect(
        (await db.query("select public.shipflow_burst('a') as ok")).rows,
      ).toEqual([{ ok: i < 8 }]);
    await db.exec(
      "reset role;update auth.sessions set created_at=now()-interval '9 hours';set role service_role",
    );
    expect((await active()).rows).toEqual([{ ok: false }]);
    await db.exec("reset role");
    const lifetime = readFileSync(
      "supabase/migrations/005_session_lifetime.sql",
      "utf8",
    );
    await db.exec(lifetime);
    await db.exec(lifetime);
    await db.exec("set role authenticated");
    await expect(active()).rejects.toThrow();
    await db.exec("reset role; set role service_role");
    expect((await active()).rows).toEqual([{ ok: true }]);
    for (const [change, ok] of [
      ["created_at=now()-interval '719 hours'", true],
      ["not_after=now()-interval '1 second'", false],
      ["not_after=null, created_at=now()-interval '720 hours'", false],
      ["created_at=now()-interval '1 day'", true],
    ] as const) {
      await db.exec(
        "reset role;update auth.sessions set " +
          change +
          ";set role service_role",
      );
      expect((await active()).rows).toEqual([{ ok }]);
    }
    await db.exec("reset role");
    const passwordOnly = readFileSync(
      "supabase/migrations/006_password_access.sql",
      "utf8",
    );
    await db.exec(passwordOnly);
    await db.exec(passwordOnly);
    expect(
      (
        await db.query<{ result: string }>(
          readFileSync("supabase/verify_security.sql", "utf8"),
        )
      ).rows.map((r) => r.result),
    ).toEqual(Array(8).fill("PASS"));
    for (const role of ["anon", "authenticated"]) {
      await db.exec("set role " + role);
      await expect(
        db.query("select * from public.memberships"),
      ).rejects.toThrow();
      await expect(active()).rejects.toThrow();
      await db.exec("reset role");
    }
    await db.exec("set role service_role");
    expect(
      (await db.query("select * from public.memberships")).rows,
    ).toHaveLength(1);
    expect((await active()).rows).toEqual([{ ok: true }]);
    await db.exec("reset role;delete from auth.sessions;set role service_role");
    expect((await active()).rows).toEqual([{ ok: false }]);
  } finally {
    await db.close();
  }
}, 20000);
