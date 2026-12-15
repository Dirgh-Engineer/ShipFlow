import { PGlite } from "@electric-sql/pglite";
import { test, expect } from "vitest";
import { readFileSync } from "node:fs";
import { initial } from "../lib/model";
import { marker } from "../lib/privacy";
test("Postgres RLS, membership, exclusive store binding, optimistic writes, expiry", async () => {
  const db = new PGlite();
  const a = crypto.randomUUID(),
    b = crypto.randomUUID();
  try {
    await db.exec(`create role authenticated; create role anon; create role service_role bypassrls;create schema auth;
create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,deleted_at timestamptz);
create function auth.uid() returns uuid language sql as $$select '${a}'::uuid$$;
grant usage on schema auth to authenticated;
revoke all on schema public from public;
grant usage on schema public to anon;
alter default privileges revoke execute on functions from public;
alter default privileges in schema public revoke all on tables from anon, authenticated, service_role;
alter default privileges in schema public revoke all on sequences from anon, authenticated, service_role;
insert into auth.users values('${a}','a@example.com',now(),null),('${b}','b@example.com',now(),null);`);
    await db.exec(readFileSync("supabase/migrations/001_shipflow.sql", "utf8"));
    await db.exec(
      readFileSync("supabase/migrations/002_retention.sql", "utf8"),
    );
    await db.exec(
      readFileSync("supabase/migrations/004_webhook_receipts.sql", "utf8"),
    );
    const receipt = (operation: string, lease = 1) =>
      db.query<{ status: string }>(
        "select public.shipflow_webhook($1,$2,$3) as status",
        ["d".repeat(64), lease, operation],
      );
    await db.exec("set role authenticated");
    await expect(receipt("claim")).rejects.toThrow();
    await expect(
      db.query("select public.shipflow_redact_audit('unit.myshopify.com')"),
    ).rejects.toThrow();
    await db.exec("reset role;set role service_role");
    expect((await receipt("claim")).rows[0].status).toBe("claimed");
    expect((await receipt("claim", 2)).rows[0].status).toBe("busy");
    await expect(receipt("complete", 2)).rejects.toThrow();
    await receipt("release");
    expect((await receipt("claim", 2)).rows[0].status).toBe("claimed");
    await receipt("complete", 2);
    expect((await receipt("claim")).rows[0].status).toBe("completed");
    await db.exec("reset role");
    const audit = await db.query<{ result: string }>(
      readFileSync("supabase/verify_security.sql", "utf8"),
    );
    expect(audit.rows.map((r) => r.result)).toEqual(Array(8).fill("PASS"));
    await db.exec("set role service_role");
    await expect(db.query("select id from auth.users")).rejects.toThrow();
    expect(
      (
        await db.query(
          "select public.verified_employee('a@example.com') as employee",
        )
      ).rows,
    ).toEqual([{ employee: a }]);
    expect(
      (await db.query("select public.take_request('test') as allowed")).rows,
    ).toEqual([{ allowed: true }]);
    await db.exec(
      "insert into privacy_requests(shop,topic,payload) values ('demo','customers/data_request','sealed'); delete from privacy_requests where shop='demo'; delete from audit_logs where event like '%demo%';",
    );
    for (const [id, email] of [
      [a, "a@example.com"],
      [b, "b@example.com"],
    ]) {
      const s = initial(false);
      s.members[email] = "Owner";
      s.identities[email] = id;
      s.audit = [
        new Date().toISOString() + " read",
        "2020-01-01T00:00:00.000Z expired",
      ];
      s.stores[id + ".myshopify.com"] = "cipher";
      s.defaults = {
        [id + ".myshopify.com"]: { index: 1, template: 2, sender: 3 },
      };
      s.reviews = {
        shop: {
          old: {
            decision: "hold",
            by: email,
            code: "TEST",
            hash: "test",
            profile: "test",
            explanation: "Synthetic review",
            time: "2020-01-01",
          },
        },
      };
      s.history.push({
        id: crypto.randomUUID(),
        by: email,
        shop: "shop",
        template: "demo",
        time: "2020-01-01",
        result: "Exported",
        orders: [{ id: "gid", number: "#1001" }],
      });
      await db.query(
        "insert into organizations(id,state) values ($1,$2) on conflict(id) do nothing",
        [id, JSON.stringify(s)],
      );
    }
    expect(
      (
        await db.query("select org from connected_stores where shop=$1", [
          a + ".myshopify.com",
        ])
      ).rows,
    ).toEqual([{ org: a }]);
    expect(
      (await db.query("select org from export_batches where shop='shop'")).rows,
    ).toHaveLength(2);
    await expect(
      db.query("select ciphertext from connected_stores"),
    ).rejects.toThrow();
    await expect(
      db.query("select public.expire_shipflow_records()"),
    ).rejects.toThrow();
    expect(
      (
        await db.query(
          "select org from memberships where user_id=$1 and email='a@example.com'",
          [a],
        )
      ).rows,
    ).toEqual([{ org: a }]);
    await db.exec("reset role");
    expect((await db.query("select * from exported_orders")).rows).toHaveLength(
      2,
    );
    await expect(
      db.query(
        "update organizations set revision=revision+1,state=jsonb_set(state,'{stores}',(select state->'stores' from organizations where id=$1)) where id=$2",
        [a, b],
      ),
    ).rejects.toMatchObject({ code: "23505" });
    await expect(
      db.query(
        "update organizations set revision=revision+1,state=jsonb_set(state,'{identities,a@example.com}',to_jsonb($1::text)) where id=$2",
        [b, a],
      ),
    ).rejects.toThrow("verified workspace owner");
    expect(
      (
        await db.query(
          "select count(*)::int as n from pg_class where relnamespace='public'::regnamespace and relkind='r' and relrowsecurity",
        )
      ).rows,
    ).toEqual([{ n: 8 }]);
    for (const role of ["anon", "authenticated"]) {
      await db.exec("set role " + role);
      for (const table of [
        "organizations",
        "connected_stores",
        "privacy_requests",
        "limits",
        "audit_logs",
        "export_batches",
        "exported_orders",
        "excel_templates",
        "template_mappings",
        "sender_profiles",
        "package_profiles",
      ]) {
        await expect(db.query("select * from " + table)).rejects.toThrow();
      }
      if (role === "anon")
        await expect(db.query("select * from memberships")).rejects.toThrow();
      await expect(
        db.query("select public.verified_employee('a@example.com')"),
      ).rejects.toThrow();
      await expect(
        db.query("select public.take_request('test')"),
      ).rejects.toThrow();
      await expect(
        db.query("update memberships set role='Owner'"),
      ).rejects.toThrow();
      await expect(
        db.query("update organizations set revision=1"),
      ).rejects.toThrow();
      await db.exec("reset role");
    }
    await db.exec("set role authenticated");
    expect((await db.query("select org from memberships")).rows).toEqual([
      { org: a },
    ]);
    await expect(db.query("select * from organizations")).rejects.toThrow();
    await expect(db.query("select * from connected_stores")).rejects.toThrow();
    await db.exec("reset role");
    await db.exec("set role service_role");
    for (const expected of [1, 0])
      expect(
        (
          await db.query(
            "update organizations set revision=1 where id=$1 and revision=0 returning id",
            [a],
          )
        ).rows,
      ).toHaveLength(expected);
    await db.exec("reset role");
    const blocks = Array.from(
      readFileSync("SUPABASE-OPERATIONS.md", "utf8").matchAll(
        /\x60{3}sql\r?\n([\s\S]+?)\x60{3}/g,
      ),
      (m) => m[1],
    );
    const preflight = await db.exec(blocks[0]);
    expect(preflight[1].rows).toHaveLength(8);
    expect(preflight[2].rows).toEqual([{ invalid_snapshots: 0 }]);
    expect(
      (await db.exec(blocks[1]))[0].rows.every(
        (r) => r.has_function_privilege === false,
      ),
    ).toBe(true);
    const rehearsal = await db.exec(blocks[2]);
    expect(rehearsal[3].rows).toEqual([{ candidates: 2, missing: 0 }]);
    expect((await db.query("select * from exported_orders")).rows).toHaveLength(
      2,
    );
    await expect(
      db.exec(readFileSync("supabase/schedule_retention.sql", "utf8")),
    ).rejects.toThrow("Enable Supabase Cron first");
    await db.exec("rollback");
    expect(
      (
        await db.query(
          "select state->'defaults'->($1::text) as chosen from organizations where id=$2",
          [a + ".myshopify.com", a],
        )
      ).rows,
    ).toEqual([{ chosen: { index: 1, template: 2, sender: 3 } }]);
    await db.exec("select expire_shipflow_records()");
    expect(
      (
        await db.query(
          "select count(*) as n from public.organizations where state->'reviews'->'shop' ? 'old'",
        )
      ).rows,
    ).toEqual([{ n: 0 }]);
    for (const org of [a, b]) {
      const found = await db.query(
        "select state->'retired'->'shop' as hashes from organizations where id=$1",
        [org],
      );
      expect(found.rows).toEqual([{ hashes: [marker(org, "shop", "gid")] }]);
    }
    expect(
      (
        await db.query(
          "select id from organizations where jsonb_array_length(state->'audit')=1",
        )
      ).rows,
    ).toHaveLength(2);
    await db.exec("select expire_shipflow_records()");
    expect((await db.query("select * from audit_logs")).rows).toHaveLength(2);
    await db.exec(`insert into audit_logs(org,event) values
      ('${a}','export unit.myshopify.com,other.myshopify.com unit.myshopify.com'),
      ('${b}','export differentunit.myshopify.com');
      set role service_role;select public.shipflow_redact_audit('unit.myshopify.com');reset role;`);
    expect(
      (
        await db.query(
          "select event from audit_logs where event like 'export %' order by event",
        )
      ).rows,
    ).toEqual([
      { event: "export [removed shop],other.myshopify.com [removed shop]" },
      { event: "export differentunit.myshopify.com" },
    ]);
    expect((await db.query("select * from exported_orders")).rows).toHaveLength(
      0,
    );
  } finally {
    await db.close();
  }
}, 20000);
