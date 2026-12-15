import { createHash, randomInt } from "node:crypto";
const localReceipts = new Map<string, { until: number; lease: number }>();
import { db, demo, shopifyReady } from "../../../lib/session";
import { seal, verify, validShop } from "../../../lib/shop";
import { State } from "../../../lib/model";
import { securityEvent, marker } from "../../../lib/privacy";
import { boundedBody } from "../../../lib/request";
export async function POST(req: Request) {
  try {
    return await handleWebhook(req);
  } catch {
    securityEvent("webhook.failed");
    return new Response(null, { status: 500 });
  }
}
async function handleWebhook(req: Request) {
  if (Number(req.headers.get("content-length")) > 2000000)
    return new Response(null, { status: 413 });
  const raw = await boundedBody(req, 2000000);
  if (!raw) return new Response(null, { status: 413 });
  if (
    demo ||
    !shopifyReady ||
    !verify(
      raw,
      req.headers.get("x-shopify-hmac-sha256") ?? "",
      process.env.SHOPIFY_CLIENT_SECRET!,
      true,
    )
  ) {
    securityEvent("webhook.rejected");
    return new Response(null, { status: 401 });
  }
  const topic = req.headers.get("x-shopify-topic"),
    shop = req.headers.get("x-shopify-shop-domain") || "";
  let body;
  try {
    body = JSON.parse(raw.toString());
  } catch {
    return new Response(null, { status: 400 });
  }
  // The HMAC covers the raw payload, not the topic header.
  if (
    !body ||
    typeof body !== "object" ||
    (topic === "customers/data_request" &&
      (!body.data_request?.id || !Array.isArray(body.orders_requested))) ||
    (topic === "customers/redact" &&
      (!Array.isArray(body.orders_to_redact) || !body.customer?.id)) ||
    (topic === "shop/redact" &&
      (!body.shop_id ||
        !body.shop_domain ||
        body.customer ||
        body.data_request ||
        body.myshopify_domain)) ||
    (topic === "app/uninstalled" && !body.myshopify_domain)
  )
    return new Response(null, { status: 400 });
  if (!validShop(shop) || shop !== (body.shop_domain || body.myshopify_domain))
    return new Response(null, { status: 400 });
  const client = db();
  const key = createHash("sha256").update(raw).digest("hex");
  const lease = randomInt(1, 2147483647);
  async function receipt(operation: string) {
    if (process.env.APP_URL?.startsWith("https:")) {
      const result = await client.rpc("shipflow_webhook", {
        digest_key: key,
        lease,
        operation,
      });
      if (result.error || !result.data) throw Error();
      return result.data as string;
    }
    const entry = localReceipts.get(key);
    if (operation === "claim") {
      for (const [k, v] of localReceipts)
        if (v.until <= Date.now()) localReceipts.delete(k);
      if (entry && entry.until > Date.now())
        return entry.lease ? "busy" : "completed";
      if (localReceipts.size >= 10000) throw Error();
      localReceipts.set(key, { until: Date.now() + 90000, lease });
      return "claimed";
    }
    if (entry?.lease !== lease) throw Error();
    if (operation === "release") localReceipts.delete(key);
    else localReceipts.set(key, { until: Date.now() + 7 * 86400000, lease: 0 });
    return "ok";
  }
  if (
    ![
      "customers/data_request",
      "customers/redact",
      "shop/redact",
      "app/uninstalled",
    ].includes(topic || "")
  )
    return new Response(null, { status: 400 });
  const claimed = await receipt("claim");
  if (claimed !== "claimed")
    return new Response(null, { status: claimed === "completed" ? 200 : 503 });
  try {
    if (topic === "customers/data_request") {
      await client
        .from("privacy_requests")
        .insert({
          shop,
          topic,
          payload: seal(
            {
              orders: body.orders_requested,
              request: { id: body.data_request.id },
            },
            shop,
          ),
        })
        .throwOnError();
      securityEvent("privacy.request");
    } else if (
      ["customers/redact", "shop/redact", "app/uninstalled"].includes(
        topic || "",
      )
    ) {
      const linked = await client
        .from("connected_stores")
        .select("org")
        .eq("shop", shop)
        .throwOnError();
      const prior = await client
        .from("export_batches")
        .select("org")
        .eq("shop", shop)
        .throwOnError();
      const retired = await client
        .from("organizations")
        .select("id")
        .contains("state", { retired: { [shop]: [] } })
        .throwOnError();
      const reviewed = await client
        .from("organizations")
        .select("id")
        .contains("state", { reviews: { [shop]: {} } })
        .throwOnError();
      const ids = [
        ...new Set(
          [...linked.data!, ...prior.data!]
            .map((r) => r.org)
            .concat(
              retired.data!.map((r) => r.id),
              reviewed.data!.map((r) => r.id),
            ),
        ),
      ];
      const { data } = await client
        .from("organizations")
        .select()
        .in("id", ids)
        .throwOnError();
      for (const row of data!) {
        const state: State = row.state;
        if (
          !Object.hasOwn(state.stores, shop) &&
          !state.history.some((b) => b.shop === shop) &&
          !state.retired?.[shop] &&
          !state.reviews?.[shop]
        )
          continue;
        if (topic !== "customers/redact") {
          delete state.stores[shop];
          if (state.reviews) delete state.reviews[shop];
          for (const member of Object.values(state.staff ?? {}))
            member.stores = member.stores.filter((x) => x !== shop);
          if (state.defaults) delete state.defaults[shop];
        }
        if (topic === "shop/redact") {
          if (state.retired) delete state.retired[shop];
          state.history = state.history.filter((b) => b.shop !== shop);
          state.audit = state.audit.map((line) =>
            line
              .split(/([ ,])/)
              .map((part) => (part === shop ? "[removed shop]" : part))
              .join(""),
          );
        }
        if (topic === "customers/redact") {
          const ids = new Set<string>(
            (body.orders_to_redact || []).map(String),
          );
          const remove = new Set(
            [...ids].map((x) =>
              marker(row.id, shop, "gid://shopify/Order/" + x),
            ),
          );
          if (state.reviews?.[shop])
            for (const k of remove) delete state.reviews[shop][k];
          if (state.retired?.[shop])
            state.retired[shop] = state.retired[shop].filter(
              (k) => !remove.has(k),
            );
          for (const b of state.history)
            if (b.shop === shop)
              b.orders = b.orders.filter(
                (o) => !ids.has(o.id.split("/").pop()!),
              );
        }
        await client
          .from("organizations")
          .update({ state, revision: row.revision + 1 })
          .eq("id", row.id)
          .eq("revision", row.revision)
          .select()
          .single()
          .throwOnError();
      }
      if (topic === "shop/redact")
        await client
          .rpc("shipflow_redact_audit", { domain_name: shop })
          .throwOnError();
      if (topic === "shop/redact")
        await client
          .from("privacy_requests")
          .delete()
          .eq("shop", shop)
          .throwOnError();
    } else return new Response(null, { status: 400 });
    await receipt("complete");
    return new Response(null, { status: 200 });
  } catch (err) {
    await receipt("release");
    throw err;
  }
}
