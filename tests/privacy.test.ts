import { test, expect, vi, beforeEach, afterEach } from "vitest";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { POST as webhook } from "../app/api/webhooks/route";
import { initial } from "../lib/model";
import { POST } from "../app/api/route";
import {
  expireSnapshot,
  secureOrigin,
  securityEvent,
  strongPassword,
  workspaceData,
  marker,
  retiredIds,
} from "../lib/privacy";
import { book, cleanTemplate } from "../lib/excel";
import { seal, unseal } from "../lib/shop";
const shop = "unit-test.myshopify.com",
  id = randomUUID(),
  batch = randomUUID();
const subject = vi.hoisted(() => ({ role: "Owner", save: vi.fn(), age: 0 }));
let s = initial(false);
vi.mock("../lib/session", () => {
  class PublicError extends Error {}
  return {
    db: () => ({
      rpc: (name: string, args: unknown) => ({
        throwOnError: async () => captured(name, args),
      }),
      from: (table: string) => {
        const query = {
          select: () => query,
          delete: () => query,
          eq: () => query,
          contains: () => query,
          in: () => query,
          insert: (data: unknown) => {
            captured(data);
            return query;
          },
          update: (data: unknown) => {
            captured(data);
            return query;
          },
          single: () => query,
          throwOnError: async () => ({
            data:
              table === "organizations"
                ? [{ id, state: s, revision: 1 }]
                : [{ org: id }],
          }),
        };
        return query;
      },
    }),
    base: "http://localhost:3000",
    demo: false,
    shopifyReady: true,
    limit: async () => {},
    throttle: async () => {},
    get: async () => "",
    cookie: async () => {},
    context: async () => ({
      id,
      email: "owner@example.com",
      role: subject.role,
      s,
      save: subject.save,
      guard: { verifiedAt: Date.now() - subject.age },
      oauthBinding: "test-session",
      version: () => 0,
      orgs: [id],
    }),
    PublicError,
    fail: (m: string) => {
      throw new PublicError(m);
    },
  };
});
const fetcher = vi.fn(),
  captured = vi.fn();
const gid = "gid://shopify/Order/42";
const post = async (params: object) =>
  POST(
    new Request("http://localhost:3000/api", {
      method: "POST",
      headers: {
        Origin: "http://localhost:3000",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ action: "load", version: 0, shop, ...params }),
    }),
  );
beforeEach(() => {
  vi.stubEnv("SHOPIFY_ALLOWED_SHOPS", shop);
  vi.stubEnv("SHOPIFY_SCOPES", "read_orders");
  vi.stubEnv("TOKEN_KEY", randomBytes(32).toString("base64"));
  vi.stubGlobal("fetch", fetcher);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  fetcher.mockReset();
  captured.mockReset();
  subject.save.mockReset();
  subject.role = "Owner";
  subject.age = 0;
  s = initial(true);
  s.stores = {
    [shop]: seal(
      {
        access_token: randomUUID(),
        scope: "read_orders",
        expires: Date.now() + 3600000,
      },
      id + shop,
    ),
  };
  s.history = [
    {
      id: batch,
      shop,
      by: "admin@example.com",
      time: new Date().toISOString(),
      template: "Parcel",
      result: "Exported",
      orders: [{ id: gid, number: "#42" }],
    },
  ];
  s.audit = ["2020-01-01T00:00:00.000Z event"];
});
test("webhook verification, topic checks and scoped privacy handling", async () => {
  const secret = randomUUID();
  vi.stubEnv("SHOPIFY_CLIENT_SECRET", secret);
  const request = (topic: string, fields: object, valid = true) => {
    const body = JSON.stringify({
      shop_id: 7,
      shop_domain: shop,
      customer: { id: 1, email: "synthetic@example.com" },
      ...fields,
    });
    const sig = createHmac("sha256", valid ? secret : "invalid")
      .update(body)
      .digest("base64");
    return webhook(
      new Request("http://localhost:3000/api/webhooks", {
        method: "POST",
        body,
        headers: {
          "x-shopify-hmac-sha256": sig,
          "x-shopify-topic": topic,
          "x-shopify-shop-domain": shop,
        },
      }),
    );
  };
  expect((await request("customers/redact", {}, false)).status).toBe(401);
  expect(
    (await request("shop/redact", { orders_to_redact: [42] })).status,
  ).toBe(400);
  expect(captured).not.toHaveBeenCalled();
  expect(
    (
      await request("customers/data_request", {
        orders_requested: [42],
        data_request: { id: 101 },
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await request("customers/data_request", {
        orders_requested: [42],
        data_request: { id: 101 },
      })
    ).status,
  ).toBe(200);
  expect(captured).toHaveBeenCalledTimes(1);
  expect(unseal(captured.mock.calls[0][0].payload, shop)).toEqual({
    orders: [42],
    request: { id: 101 },
  });
  s.history.push({ ...s.history[0], shop: "another.myshopify.com" });
  s.retired = { [shop]: [marker(id, shop, gid)] };
  expect(
    (await request("customers/redact", { orders_to_redact: [42] })).status,
  ).toBe(200);
  expect(s.history[0].orders).toEqual([]);
  expect(s.retired[shop]).toEqual([]);
  expect(s.history[1].orders).toHaveLength(1);
  s.audit = [
    "export " + shop + ",another.myshopify.com",
    "export longer" + shop,
  ];
  expect((await request("shop/redact", { customer: undefined })).status).toBe(
    200,
  );
  expect(s.audit).toEqual([
    "export [removed shop],another.myshopify.com",
    "export longer" + shop,
  ]);
  expect(captured).toHaveBeenCalledWith("shipflow_redact_audit", {
    domain_name: shop,
  });
  expect(s.history.map((b) => b.shop)).toEqual(["another.myshopify.com"]);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
test.each(["Owner", "Administrator"])(
  "multi-store connect for %s requires an explicit approved domain",
  async (role) => {
    subject.role = role;
    const other = "second.myshopify.com";
    vi.stubEnv(
      "SHOPIFY_ALLOWED_SHOPS",
      shop + ", SECOND.myshopify.com, " + other,
    );
    const loaded = await (await post({ page: "stores" })).json();
    expect(loaded.allowedShop).toEqual(shop + "," + other);
    const request = async (domain: string) =>
      post({ action: "connect", shop: domain });
    for (const domain of [
      "",
      " ",
      "other.myshopify.com",
      other + ".invalid",
      other + "/",
      "https://" + other,
      "user@" + other,
    ]) {
      expect((await request(domain)).status).toBe(400);
    }
    const link = new URL(
      (await (await request(" SECOND.myshopify.com ")).json()).url,
    );
    expect(link.origin).toBe("https://" + other);
    expect(link.pathname).toBe("/admin/oauth/authorize");
    expect(link.searchParams.get("scope")).toBe("read_orders");
    expect(fetcher).not.toHaveBeenCalled();
  },
);
test("multi-store employee cannot view or query a newly connected store", async () => {
  const other = "second.myshopify.com",
    email = "owner@example.com";
  subject.role = "Shipping employee";
  s.stores[other] = seal({}, id + other);
  s.identities[email] = id;
  s.staff = {
    [email]: {
      uid: id,
      name: "Staff",
      role: "Shipping employee",
      stores: [shop],
      status: "Active",
      created: "",
      revokedAt: 0,
    },
  };
  const data = await (await post({ page: "history" })).json();
  expect(data.stores).toEqual([shop]);
  expect(data.allowedShop).toBe("");
  expect((await post({ page: "orders", shop: other })).status).toBe(400);
  expect(fetcher).not.toHaveBeenCalled();
});
test("employee permissions block writes, staff, Shopify authorization and historical exports before side effects", async () => {
  subject.role = "Shipping employee";
  for (const action of [
    "connect",
    "disconnect",
    "member",
    "defaults",
    "sender",
    "package",
    "template",
    "review",
    "export",
  ]) {
    const r = await post({
      action,
      password: "!Aa8" + randomUUID(),
      batch: action === "export" ? batch : undefined,
    });
    expect(r.status).toBe(400);
  }
  expect(subject.save).not.toHaveBeenCalled();
  expect(fetcher).not.toHaveBeenCalled();
  expect((await post({ action: "load", page: "history" })).status).toBe(400);
  subject.role = "Owner";
  expect((await post({ action: "load", page: "history" })).status).toBe(200);
});
test("password and transport boundaries", async () => {
  expect(strongPassword("Complex&Unique931")).toBe(true);
  for (const password of [
    "abc",
    "Password123456789!",
    "aaaaaaaaaaaaaaaa",
    "N0short!",
  ]) {
    expect(strongPassword(password)).toBe(false);
    for (const action of ["register", "password"])
      expect((await post({ action, password })).status).toBe(400);
  }
  expect(secureOrigin("http://example.com")).toBe(false);
  expect(secureOrigin("https://example.com")).toBe(true);
  expect(secureOrigin("http://localhost:3000")).toBe(true);
});
test("viewer cannot fetch recipients, sender details or batch references", async () => {
  subject.role = "Viewer";
  for (const page of ["orders", "history", "senders", "account"]) {
    const data = await (await post({ page, shop: "" })).json();
    expect([
      data.rows,
      data.senders,
      data.history,
      data.audit,
      data.exportedIds,
    ]).toEqual([[], [], [], [], []]);
  }
  expect((await post({ action: "export", ids: [gid] })).status).toBe(400);
  expect(fetcher).not.toHaveBeenCalled();
});
test("history is store scoped, with no fresh Shopify fetch and no staff email for shipping role", async () => {
  subject.role = "Shipping employee";
  s.identities["owner@example.com"] = id;
  s.staff = {
    "owner@example.com": {
      uid: id,
      name: "Staff",
      role: "Shipping employee",
      stores: [shop],
      created: new Date().toISOString(),
      status: "Active",
      revokedAt: 0,
    },
  };
  s.history.push({ ...s.history[0], shop: "another.myshopify.com" });
  const data = await (await post({ page: "history" })).json();
  expect(data.history).toHaveLength(1);
  expect(data.history[0].by).toBe("Staff");
  expect(subject.save).toHaveBeenCalledWith(
    expect.stringContaining("export history"),
  );
  expect(fetcher).not.toHaveBeenCalled();
  expect(
    workspaceData(s, subject.role, shop, "orders", id, []).senders[0],
  ).toEqual({
    Company: "Smoke2Snack",
  });
});
test("failed access logging blocks order retrieval", async () => {
  subject.save.mockRejectedValueOnce(Error("audit unavailable"));
  expect((await post({ page: "orders" })).status).toBe(400);
  expect(fetcher).not.toHaveBeenCalled();
});
test("explicit re-export preview selects only this batch and has no cache", async () => {
  fetcher.mockResolvedValueOnce(
    Response.json({
      data: {
        nodes: [
          {
            id: gid,
            name: "#42",
            createdAt: "2026-12-10",
            requiresShipping: true,
            email: "buyer@example.com",
            shippingAddress: { name: "Synthetic", phone: "+16045550100" },
          },
        ],
      },
    }),
  );
  const response = await post({ page: "history", batch });
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  const { rows } = await response.json();
  expect(rows[0].customer).toBe("Synthetic");
  expect(rows[0].contactIssue).toBe("");
  expect(rows[0]).not.toHaveProperty("email");
  expect(rows[0]).not.toHaveProperty("phone");
  expect(JSON.parse(fetcher.mock.calls[0][1].body).variables).toEqual({
    ids: [gid],
  });
  expect(subject.save.mock.invocationCallOrder[0]).toBeLessThan(
    fetcher.mock.invocationCallOrder[0],
  );
  expect(JSON.stringify(s)).not.toContain("Synthetic");
});
test("retention limits, security log allowlist and metadata removal", async () => {
  s.history.push({ ...s.history[0], time: "2020-01-01" });
  expect(expireSnapshot(s, id)).toBe(true);
  expect(s.history).toHaveLength(1);
  expect(s.audit).toHaveLength(0);
  securityEvent("access.denied");
  expect(
    Object.keys(JSON.parse(vi.mocked(console.warn).mock.calls[0][0])).sort(),
  ).toEqual(["event", "source", "time"]);
  const wb = await book();
  wb.creator = "Secret author";
  const sheet = wb.worksheets[0];
  sheet.addRow(["Order"]);
  sheet.getCell("A2").font = { bold: true };
  const clean = await book(await cleanTemplate(sheet));
  expect(clean.creator).not.toBe("Secret author");
  expect(clean.worksheets[0].getCell("A2").font.bold).toBe(true);
});
test("employee cannot override carrier with demo, or write defaults", async () => {
  subject.role = "Shipping employee";
  s.identities["owner@example.com"] = id;
  s.staff = {
    "owner@example.com": {
      uid: id,
      name: "Staff",
      role: "Shipping employee",
      stores: [shop],
      created: new Date().toISOString(),
      status: "Active",
      revokedAt: 0,
    },
  };
  s.templates.push({
    name: "Custom",
    headers: ["Reference", "Phone"],
    map: ["number", "phone"],
  });
  s.defaults = { [shop]: { index: 0, sender: 0, template: 1 } };
  expect(
    (await post({ action: "defaults", sender: 0, template: 0 })).status,
  ).toBe(400);
  expect(
    (await post({ action: "export", template: 0, ids: [gid] })).status,
  ).toBe(400);
  expect(fetcher).not.toHaveBeenCalled();
});
test("expired history cannot unlock exports, even on a crafted request", async () => {
  s.history[0].time = "2020-01-01";
  expect(expireSnapshot(s, id)).toBe(true);
  expect(expireSnapshot(s, id)).toBe(false);
  expect(s.history).toEqual([]);
  expect(JSON.stringify(s.retired)).not.toContain(gid);
  expect(retiredIds(s, id, shop, [gid])).toEqual([gid]);
  expect(retiredIds(s, randomUUID(), shop, [gid])).toEqual([]);
  expect(retiredIds(s, id, "elsewhere.myshopify.com", [gid])).toEqual([]);
  const node = {
    id: gid,
    name: "#42",
    email: "person@example.com",
    createdAt: "2025-01-01",
    requiresShipping: true,
    displayFulfillmentStatus: "UNFULFILLED",
    shippingAddress: {
      name: "Test Recipient",
      phone: "+16045550123",
      address1: "1 Test Ave",
      city: "Vancouver",
      provinceCode: "BC",
      zip: "V6B 1A1",
      countryCodeV2: "CA",
    },
  };
  fetcher.mockResolvedValueOnce(Response.json({ data: { nodes: [node] } }));
  const r = await post({ action: "export", ids: [gid] });
  expect((await r.json()).error).toContain("Already exported");
  expect(JSON.stringify(s)).not.toContain(node.email);
  expect(JSON.stringify(s)).not.toContain(node.shippingAddress.phone);
  s.templates.push({
    name: "Custom",
    headers: ["Reference", "Phone"],
    map: ["number", "phone"],
  });
  s.defaults = { [shop]: { index: 0, sender: 0, template: 1 } };
  const fresh = "gid://shopify/Order/43";
  fetcher.mockResolvedValueOnce(
    Response.json({
      data: { nodes: [{ ...node, id: fresh, name: "#43", email: null }] },
    }),
  );
  const exported = await post({ action: "export", ids: [fresh] });
  expect(exported.status).toBe(200);
  expect(s.history[0].template).toBe("Custom");
  const query = JSON.parse(fetcher.mock.calls.at(-1)![1].body).query;
  expect(query).toMatch(/^query SelectedOrders/);
  expect(query).not.toMatch(/mutation|\bemail\b/i);
});
test("administrator may start read-only OAuth and disconnect a store with administrator rights", async () => {
  subject.role = "Administrator";
  vi.stubEnv("SHOPIFY_CLIENT_ID", randomUUID());
  const uri = new URL((await (await post({ action: "connect" })).json()).url);
  expect(uri.hostname).toBe(shop);
  expect(uri.searchParams.get("scope")).toBe("read_orders");
  expect(
    (await post({ action: "connect", shop: "other.myshopify.com" })).status,
  ).toBe(400);
  subject.age = 300001;
  const response = await post({ action: "disconnect" });
  expect(response.status).toBe(200);
  expect(s.stores[shop]).toBeUndefined();
  expect(subject.save).toHaveBeenCalledWith("disconnect " + shop);
  expect(fetcher).not.toHaveBeenCalled();
});
test.each(["Owner", "Administrator"])(
  "%s can see retained history without restoring disconnected store access",
  async (role) => {
    subject.role = role;
    delete s.stores[shop];
    const result = await (await post({ page: "history", shop: "" })).json();
    expect(result.history[0].id).toBe(batch);
    expect(result.history[0].by).toBe("admin@example.com");
    expect(result.stores).toHaveLength(0);
    expect((await post({ page: "history", batch })).status).toBe(400);
    expect(fetcher).not.toHaveBeenCalled();
  },
);
