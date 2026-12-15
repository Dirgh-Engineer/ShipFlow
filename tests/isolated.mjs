// Loopback Playwright adapter. Only GETs for the UI go to the local build.
import http from "node:http";
import net from "node:net";
import { randomUUID, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { AsyncLocalStorage } from "node:async_hooks";
import ts from "typescript";
process.env.SHIPFLOW_UI_PORT ??= "3000";
const dir = mkdtempSync(".next/qa-"),
  shop = "fixture.myshopify.com",
  second = "other.myshopify.com",
  base = "http://127.0.0.1:3100";
Object.assign(process.env, {
  APP_URL: base,
  SHOPIFY_ALLOWED_SHOPS: shop + "," + second,
  TOKEN_KEY:
    process.env.SHIPFLOW_TEST_KEY || randomBytes(32).toString("base64"),
  SHIPFLOW_DEMO: "false",
});
for (const file of [
  "lib/request",
  "lib/model",
  "lib/address",
  "lib/authz",
  "lib/auth",
  "lib/shipping",
  "lib/mapping",
  "lib/privacy",
  "lib/session",
  "lib/shop",
  "lib/excel",
  "app/api/route",
]) {
  mkdirSync(dir + "/" + file.slice(0, file.lastIndexOf("/")), {
    recursive: true,
  });
  writeFileSync(
    dir + "/" + file + ".js",
    ts.transpileModule(readFileSync(file + ".ts", "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    }).outputText,
  );
}
const require = createRequire(import.meta.url),
  load = (name) => require("../" + dir + "/" + name);
const session = load("lib/session"),
  model = load("lib/model"),
  api = load("lib/shop"),
  sessions = new Map(),
  local = new AsyncLocalStorage();
api.orders = async (host, token, ids) => {
  const rows = model.fixtures();
  if (host === second) {
    rows[0].line2 = "PMB 36";
    rows[1].line2 = "General delivery";
    rows[2].address = "";
  }
  return rows.filter((o) => !ids || ids.includes(o.id));
};
Object.assign(session, {
  shopifyReady: true,
  db: () => {
    throw Error();
  },
  limit: async () => {},
  throttle: async () => {},
  get: async () => "",
  cookie: async () => {},
  context: async () => {
    const { id, mode } = local.getStore();
    if (!sessions.has(id)) {
      const s = model.initial(true);
      s.stores = {
        [shop]: api.seal(
          { scope: "read_orders", expires: Date.now() + 3600000 },
          id + shop,
        ),
      };
      if (mode) {
        s.stores[second] = api.seal(
          { scope: "read_orders", expires: Date.now() + 3600000 },
          id + second,
        );
        s.defaults = Object.fromEntries(
          [shop, second].map((k) => [k, { template: 0, index: 0, sender: 0 }]),
        );
        if (mode === "employee") {
          s.staff = {
            "owner@example.com": {
              uid: id,
              role: "Shipping employee",
              status: "Active",
              stores: [shop],
            },
          };
          s.identities = { "owner@example.com": id };
        }
      }
      sessions.set(id, { s, v: 0 });
    }
    const record = sessions.get(id),
      s = structuredClone(record.s);
    let v = record.v;
    return {
      id,
      s,
      orgs: [id],
      role: mode === "employee" ? "Shipping employee" : "Owner",
      email: "owner@example.com",
      guard: { verifiedAt: Date.now() },
      version: () => v,
      save: async () => {
        if (v !== record.v) session.fail("Conflict");
        record.s = structuredClone(s);
        record.v = ++v;
      },
    };
  },
});
const { POST } = load("app/api/route");
http
  .createServer(async (req, res) => {
    if (req.method === "GET" && !req.url.startsWith("/api")) {
      const proxy = http.get(
        {
          host: "127.0.0.1",
          port: Number(process.env.SHIPFLOW_UI_PORT || 3000),
          path: req.url,
          headers:
            /^\/(dashboard|orders|history|stores|templates|packages|senders|employees|audit|security|account|privacy|terms)(?:[?\/]|$)/.test(
              req.url,
            )
              ? {
                  cookie:
                    "sessionGuard=" +
                    api.seal(
                      {
                        start: Date.now(),
                        remember: false,
                        uid: randomUUID(),
                        sid: randomUUID(),
                        email: "qa@example.invalid",
                      },
                      "shipflow-session-v3",
                    ),
                }
              : {},
        },
        (r) => {
          res.writeHead(r.statusCode, r.headers);
          r.pipe(res);
        },
      );
      proxy.on("error", () => {
        res.writeHead(503);
        res.end();
      });
      return;
    }
    if (req.method !== "POST" || req.url !== "/api") {
      res.writeHead(404);
      res.end();
      return;
    }
    const id =
        req.headers.cookie?.match(/qa=([a-f0-9-]+)/)?.[1] || randomUUID(),
      chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const r = await local.run({ id, mode: req.headers["x-fixture"] }, () =>
      POST(
        new Request(base + "/api", {
          method: "POST",
          headers: req.headers,
          body: Buffer.concat(chunks),
        }),
      ),
    );
    res.writeHead(r.status, {
      ...Object.fromEntries(r.headers),
      "set-cookie": "qa=" + id + "; Path=/; HttpOnly; SameSite=Strict",
    });
    res.end(Buffer.from(await r.arrayBuffer()));
  })
  .on("upgrade", (req, socket, head) => {
    if (!req.url.startsWith("/_next/hmr?") || !process.env.SHIPFLOW_UI_PORT)
      return socket.destroy();
    const upstream = net.connect(
      Number(process.env.SHIPFLOW_UI_PORT),
      "127.0.0.1",
      () => {
        upstream.write(
          "GET " +
            req.url +
            " HTTP/1.1\r\nHost: 127.0.0.1:" +
            process.env.SHIPFLOW_UI_PORT +
            "\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: " +
            req.headers["sec-websocket-key"] +
            "\r\n\r\n",
        );
        upstream.write(head);
        socket.pipe(upstream).pipe(socket);
      },
    );
    socket.on("error", () => upstream.destroy());
    upstream.on("error", () => socket.destroy());
  })
  .listen(3100, "127.0.0.1", () => process.send?.("ready"));
process.on("disconnect", () => process.exit(0));
