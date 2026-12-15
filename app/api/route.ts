import { z } from "zod";
import {
  base,
  context,
  cookie,
  db,
  demo,
  fail,
  get,
  limit,
  throttle,
  PublicError,
  shopifyReady,
} from "../../lib/session";
import {
  admin,
  validMapping,
  columns,
  fixtures,
  Fields,
  pack,
  sender,
  ship,
  Order,
} from "../../lib/model";
import {
  authenticate,
  freshMfa,
  reverify,
  manageMember,
  staffDirectory,
  changePassword,
  logout,
} from "../../lib/auth";
import { authorizedStores } from "../../lib/authz";
import {
  choose,
  groups,
  decide,
  exportFiles,
  projection,
} from "../../lib/shipping";
import { mappingIssues } from "../../lib/mapping";
import { isMaster, book, cleanTemplate } from "../../lib/excel";
import {
  orders,
  seal,
  token,
  unseal,
  allowedShop,
  callbackParams,
  checkState,
  readScope,
  ShopifyAccessError,
} from "../../lib/shop";
import { NextResponse } from "next/server";
import {
  passwordHint,
  strongPassword,
  workspaceData,
  securityEvent,
} from "../../lib/privacy";
const e = process.env;
const reply = (data: unknown) =>
  NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
const schema = z.object({
  settings: z.boolean().optional(),
  remember: z.boolean().optional(),
  stepCode: z
    .string()
    .regex(/^\d{6}$/)
    .optional(),
  action: z.enum([
    "mode",
    "resume",
    "mfa",
    "enroll",
    "activate",
    "review",
    "logout",
    "login",
    "register",
    "forgot",
    "recover",
    "password",
    "load",
    "member",
    "sender",
    "package",
    "template",
    "inspect",
    "defaults",
    "connect",
    "disconnect",
    "export",
  ]),
  assigned: z.array(z.string().max(80)).max(100).optional(),
  page: z.string().max(32).optional(),
  shop: z.string().max(80).default(""),
  org: z.string().uuid().optional(),
  email: z
    .string()
    .email()
    .transform((x) => x.toLowerCase())
    .optional(),
  password: z.string().min(8).max(128).optional(),
  code: z.string().optional(),

  fields: z.record(z.string(), z.string().max(200)).default({}),
  index: z.number().int().nonnegative().default(0),
  sender: z.number().int().nonnegative().optional(),
  template: z.number().int().nonnegative().optional(),
  edit: z.number().int().positive().optional(),
  fixed: z.array(z.string().max(200)).max(80).default([]),
  version: z.number().optional(),
  ids: z.array(z.string().max(180)).max(2000).default([]),
  data: z.string().max(1400000).optional(),
  map: z.array(z.string()).max(80).default([]),
  batch: z.string().uuid().optional(),
});
import { boundedBody } from "../../lib/request";
export async function POST(req: Request) {
  let error = "Unable to complete request. Check configuration and try again.";
  let attempted = "";
  try {
    if (
      req.headers.get("origin") !== base ||
      !req.headers.get("content-type")?.startsWith("application/json") ||
      Number(req.headers.get("content-length")) > 1600000
    )
      return new Response(null, { status: 403 });
    await limit(req);
    const bytes = await boundedBody(req, 1600000);
    if (!bytes) return new Response(null, { status: 413 });
    const raw = JSON.parse(new TextDecoder().decode(bytes)),
      a = schema.parse(raw),
      { action, password, fields: f, index } = a;
    attempted = action;
    const page =
      a.page ??
      (action === "member" ? "employees" : a.settings ? "settings" : "orders");
    if (
      ["register", "password"].includes(action) &&
      !strongPassword(password || "")
    )
      fail(passwordHint);
    if (action === "mode") return reply({ demo });
    if (action === "logout") return reply(await logout());
    if (
      [
        "login",
        "register",
        "forgot",
        "recover",
        "mfa",
        "enroll",
        "activate",
      ].includes(action)
    )
      return reply(await authenticate(a));
    const ctx = await context(a.org),
      { id, s, save, role } = ctx;
    if (action === "resume") return reply({ authenticated: !demo });
    if (["member", "connect", "disconnect"].includes(action) && !admin(role))
      fail("Access denied");
    if ((action === "export" && !ship(role)) || (a.batch && !admin(role)))
      fail("Access denied");
    if (!["load", "export", "password"].includes(action) && !admin(role))
      fail("Administrator required.");
    if (
      action !== "load" &&
      action !== "password" &&
      ctx.version() !== a.version
    )
      fail("Workspace changed. Refresh before continuing.");
    const sensitive =
      [
        "password",
        "member",
        "connect",
        "disconnect",
        "defaults",
        "sender",
        "package",
        "template",
        "review",
      ].includes(action) ||
      (action === "export" && !!a.batch);
    if (!demo && sensitive && !freshMfa(ctx)) {
      if (!a.stepCode)
        return NextResponse.json(
          { requireMfa: true },
          { status: 428, headers: { "Cache-Control": "no-store" } },
        );
      await reverify(ctx, a.stepCode);
    }
    if (action === "password") {
      if (demo || !password) fail("Check password.");
      await changePassword(ctx, password);
      return reply({ url: "/login" });
    }
    if (action === "member") return reply(await manageMember(ctx, a));
    if (action === "export" && !demo)
      await throttle(id + "|" + ctx.email, "export");
    const preferred = await get("shop");
    const stores = authorizedStores(s, role, ctx.email);
    const multi = ["orders", "dashboard", "history"].includes(page);
    const allHistory =
      action === "load" && page === "history" && !a.batch && admin(role);
    let shop =
      a.shop ||
      (allHistory ? "*" : "") ||
      (stores.includes(preferred) ||
      (preferred === "*" && multi && stores.length > 1)
        ? preferred
        : stores[0] || "");
    if (action === "connect") {
      if (demo || !shopifyReady)
        fail("Live connections require Supabase and Shopify configuration.");
      if (!allowedShop(shop))
        fail("This Shopify domain is not allowed in this environment.");
      const state = crypto.randomUUID();
      await cookie(
        "oauth",
        seal({ shop, state, expires: Date.now() + 600000 }, ctx.oauthBinding),
        600,
      );
      return reply({
        url:
          "https://" +
          shop +
          "/admin/oauth/authorize?" +
          new URLSearchParams({
            client_id: e.SHOPIFY_CLIENT_ID!,
            scope: readScope,
            redirect_uri: base + "/api",
            state,
          }),
      });
    }
    if (action === "disconnect") {
      if (demo) fail("The demo store stays connected.");
      if (!stores.includes(shop)) fail("Store unavailable.");
      delete s.stores[shop];
      for (const member of Object.values(s.staff ?? {}))
        member.stores = member.stores.filter((x) => x !== shop);
      if (s.defaults) delete s.defaults[shop];
      shop = Object.keys(s.stores)[0] || "";
      await save("disconnect " + a.shop);
    }
    const available = authorizedStores(s, role, ctx.email);
    if (
      shop === "*" &&
      (!multi ||
        !["load", "export"].includes(action) ||
        (!available.length && !allHistory))
    )
      fail("Choose a single authorized store.");
    if (shop && shop !== "*" && !available.includes(shop))
      fail("Store unavailable.");
    if (action === "defaults") {
      if (
        !shop ||
        !Object.hasOwn(s.stores, shop) ||
        a.template === undefined ||
        a.sender === undefined ||
        !s.templates[a.template] ||
        !s.packages[index] ||
        !s.senders[a.sender]
      )
        fail("Select an available store, template, sender and package.");
      const t = s.templates[a.template];
      if (
        !validMapping(t.map) ||
        mappingIssues(t.headers, t.map, t.fixed, t.master).length
      )
        fail("Check required mappings before assigning this template.");
      (s.defaults ??= {})[shop] = {
        index,
        sender: a.sender,
        template: a.template,
      };
      await save("export defaults " + shop);
    }
    if (action === "sender" || action === "package") {
      if (
        action === "package" &&
        !/^[1-9]\d{0,3}$/.test(f["Number of packages"] || "")
      )
        fail("Enter a package count from 1 to 9999.");
      const keys = action === "sender" ? sender : pack;
      if (keys.some((k) => k !== "Line 2" && !f[k]?.trim()))
        fail("Complete required fields.");
      if (action === "package") {
        if (
          pack
            .filter((k) => ["Length", "Width", "Height", "Weight"].includes(k))
            .some((k) => !Number.isFinite(+f[k]) || +f[k] <= 0) ||
          !["lb", "kg", "oz", "g"].includes(f["Weight unit"]) ||
          !["in", "cm"].includes(f["Dimension unit"]) ||
          !["Yes", "No"].includes(f["PO boxes"])
        )
          fail("Check dimensions, weight and units.");
      } else z.string().email().parse(f.Email);
      const list = action === "sender" ? s.senders : s.packages;
      if (index > list.length) fail("Invalid profile.");
      list[index] = Object.fromEntries(keys.map((k) => [k, f[k]]));
      await save(action + " profile");
    }
    if (action === "inspect" || action === "template") {
      error =
        "Use a blank, single-sheet XLSX under 1 MB with row-one headers and no formulas or links.";
      const existing =
        action === "template" && a.edit !== undefined
          ? s.templates[a.edit]
          : undefined;
      const source = a.edit === undefined ? a.data : existing?.data;
      if (!source) fail(error);
      const sheet = (await book(source)).worksheets[0];
      const headers = Array.from(
        { length: sheet.columnCount },
        (_, i) => sheet.getCell(1, i + 1).text,
      );
      if (headers.some((x) => !x.trim())) fail(error);
      const master = isMaster(source);
      if (action === "inspect") return reply({ headers, master });
      const issues = mappingIssues(headers, a.map, a.fixed, master);
      if (issues.length) fail(issues.join(". "));
      if (
        !f.Name?.trim() ||
        a.map.length !== headers.length ||
        a.map.some((x) => x && x !== "fixed" && !columns.includes(x)) ||
        !validMapping(a.map)
      )
        fail(
          "Name the template and check the order number and recipient phone mappings.",
        );
      s.templates[a.edit ?? s.templates.length] = {
        name: f.Name,
        data: master || existing ? source : await cleanTemplate(sheet),
        master,
        fixed: a.map.map((k, i) => (k === "fixed" ? a.fixed[i] : "")),
        map: a.map,
        headers,
      };
      await save("template");
    }
    if (shop && !allHistory) await cookie("shop", shop);
    // Retained batches remain readable after disconnect. Never extend the
    // live order, re-export, or employee scopes to disconnected stores.
    const scope =
      shop === "*"
        ? allHistory
          ? [...new Set([...available, ...s.history.map((b) => b.shop)])]
          : available
        : shop
          ? [shop]
          : [];
    const preview =
      action === "load" && page === "history" && a.batch
        ? s.history.find((h) => h.shop === shop && h.id === a.batch)
        : undefined;
    if (a.batch && !preview && action !== "export") fail("Batch unavailable.");
    const listing =
      action === "load" &&
      !a.settings &&
      ["orders", "dashboard"].includes(page);
    const args = {
      ...a,
      shop,
      index: Object.hasOwn(raw, "index") ? index : undefined,
    };
    const selection = action === "export" || action === "review";
    if (
      selection &&
      (!a.ids.length ||
        new Set(a.ids).size !== a.ids.length ||
        (action === "review" && a.ids.length !== 1))
    )
      fail("Choose distinct orders before exporting.");
    const plans = selection
      ? groups(args, scope)
      : new Map(scope.map((x) => [x, preview?.orders.map((o) => o.id)]));
    const rows: Order[] = [],
      exportedIds: string[] = [];
    const fetched = new Map<string, Order[]>();
    if (
      scope.length &&
      ship(role) &&
      !demo &&
      (listing ||
        selection ||
        preview ||
        (action === "load" && page === "history"))
    ) {
      await save(
        "access requested " +
          scope.join(",") +
          " " +
          (selection
            ? action
            : preview
              ? "repeat preview"
              : listing
                ? "order review"
                : "export history") +
          (selection ? " count=" + a.ids.length : ""),
      );
    }
    if (ship(role) && (listing || selection || preview)) {
      for (const [store, ids] of plans) {
        if (ids && (!ids.length || ids.length > 1000))
          fail("Select one to 1,000 orders per store.");
        const pref = choose(
          s,
          store,
          role,
          action === "export" ? args : undefined,
        );
        let fresh: Order[];
        if (demo) fresh = fixtures().filter((o) => !ids || ids.includes(o.id));
        else {
          error =
            "Shopify unavailable. Refresh before shipping. Check access and store configuration.";
          if (!shopifyReady || !allowedShop(store))
            fail("Shopify access is disabled for this store.");
          let t = unseal(s.stores[store], id + store);
          if (t.scope !== readScope) fail("Reconnect with read_orders only.");
          if (t.expires < Date.now() + 120000) {
            t = await token(store, {
              grant_type: "refresh_token",
              refresh_token: t.refresh_token,
            });
            s.stores[store] = seal(t, id + store);
            await save("refresh " + store);
          }
          fresh = await orders(
            store,
            t.access_token,
            ids,
            action === "review"
              ? false
              : action === "export" || !admin(role) || shop === "*"
                ? !!s.templates[pref.template]?.map.includes("email")
                : s.templates.some((x) => x.map.includes("email")),
          );
        }
        if (action === "review") {
          if (!ids || fresh.length !== 1 || fresh[0].id !== ids[0])
            fail("Refresh to review the order.");
          const event = decide(
            s,
            id,
            store,
            fresh[0],
            s.packages[index],
            ctx.email,
            role,
            f,
          );
          await save(event);
          return reply({ shop: a.page === "history" ? store : undefined });
        }
        if (action === "export") fetched.set(store, fresh);
        else {
          const visible = projection(s, id, store, fresh, shop === "*");
          rows.push(...visible.rows);
          exportedIds.push(...visible.exportedIds);
        }
      }
    }
    if (action === "export") {
      error = "Export could not be confirmed. Check history before retrying.";
      const result = await exportFiles(s, id, ctx.email, role, args, fetched);
      await save(result.audit);
      if (a.ids.length >= 100) securityEvent("export.bulk");
      return result.response;
    }
    const visibleState = {
      ...s,
      history: s.history.filter((b) => scope.includes(b.shop)),
      defaults: Object.fromEntries(
        Object.entries(s.defaults ?? {}).filter(([k]) => available.includes(k)),
      ),
    };
    const all = visibleState.history;
    return reply({
      demo,
      id,
      email: ctx.email,
      orgs: ctx.orgs,
      version: ctx.version(),
      role,
      shop,
      stores: available,
      allowedShop: admin(role) ? e.SHOPIFY_ALLOWED_SHOP || "" : "",
      preview: preview?.id,
      ...workspaceData(
        visibleState,
        role,
        shop,
        action === "load" ? page : "settings",
        id,
        rows,
      ),
      rows,
      exportedIds,
      ...(page === "employees" && admin(role)
        ? { staff: await staffDirectory(ctx) }
        : {}),
      ...(page === "audit" && admin(role)
        ? {
            reviewLog: Object.entries(s.reviews ?? {}).flatMap(([shop, r]) =>
              Object.values(r).map(
                ({ decision, time, code, by, explanation }) => ({
                  shop,
                  decision,
                  time,
                  code,
                  by,
                  explanation,
                }),
              ),
            ),
          }
        : {}),
      ...(page === "dashboard" && ship(role)
        ? {
            activity: all.map(({ time, shop, orders, by, result }) => ({
              time,
              shop,
              count: orders.length,
              by: admin(role) ? by : "Staff",
              result,
            })),
          }
        : {}),
    });
  } catch (err) {
    if (attempted === "export") securityEvent("export.failed");
    else if (
      ["login", "forgot", "activate", "recover", "mfa"].includes(attempted)
    )
      securityEvent("auth.failed");
    else if (
      err instanceof PublicError &&
      ["Access denied", "Administrator required."].includes(err.message)
    )
      securityEvent("access.denied");
    else if (!(err instanceof PublicError || err instanceof z.ZodError))
      securityEvent("api.failed");
    return NextResponse.json(
      {
        error:
          err instanceof ShopifyAccessError
            ? "Shopify denied access. Verify read_orders and protected access to name, address, email and phone in the Dev Dashboard."
            : err instanceof PublicError
              ? err.message
              : err instanceof z.ZodError
                ? "Check the submitted fields and password requirements."
                : error,
      },
      { status: 400 },
    );
  }
}
export async function GET(req: Request) {
  try {
    if (demo || !shopifyReady) throw Error();
    const { shop, state, code } = callbackParams(
      req.url,
      e.SHOPIFY_CLIENT_SECRET!,
    );
    const ctx = await context();
    const { id, oauthBinding, s, role, save } = ctx;
    if (!admin(role) || !freshMfa(ctx)) throw Error();
    checkState(await get("oauth"), oauthBinding, shop, state);
    await cookie("oauth", "", 0);
    const existing = await db()
      .from("connected_stores")
      .select("org")
      .eq("shop", shop)
      .maybeSingle()
      .throwOnError();
    if (existing.data && existing.data.org !== id) throw Error();
    const params: Fields = { code, expiring: "1" };
    s.stores[shop] = seal(await token(shop, params), id + shop);
    await save("connected " + shop);
    await cookie("shop", shop);
    return NextResponse.redirect(base + "/orders");
  } catch {
    securityEvent("oauth.rejected");
    return NextResponse.redirect(base + "/stores?failed=1");
  }
}
