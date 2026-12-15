import { createHmac, randomUUID } from "node:crypto";
import JSZip from "jszip";
import { classify } from "./address";
import {
  type State,
  type Fields,
  type Order,
  type Batch,
  admin,
  profileKey,
  status,
  scopedId,
  validMapping,
} from "./model";
import { selection, mappingIssues } from "./mapping";
import { marker, retiredIds, forReview } from "./privacy";
import { generate } from "./excel";
import { fail } from "./session";

function signature(org: string, shop: string, o: Order) {
  // Opaque, server-only keyed binding. Never persist a normalized address.
  return createHmac("sha256", process.env.TOKEN_KEY || sandboxKey)
    .update(
      JSON.stringify([
        "review-v1",
        org,
        shop,
        o.id,
        o.address,
        o.line2,
        o.line3,
        o.city,
        o.province,
        o.postal,
        o.country,
        o.station,
      ]),
    )
    .digest("hex");
}
const sandboxKey = randomUUID();
export function reviewed(s: State, org: string, shop: string, o: Order): Order {
  const reviewToken = signature(org, shop, o);
  const r = s.reviews?.[shop]?.[marker(org, shop, o.id)];
  const valid =
    r?.hash === reviewToken &&
    Date.now() - Date.parse(r.time) < 30 * 86400000 &&
    r.code === classify(o).code;
  return {
    ...o,
    shop,
    reviewToken,
    reviewDecision: valid ? r.decision : undefined,
    approvedFor: valid && r.decision === "approve" ? r.profile : undefined,
  };
}
export function decide(
  s: State,
  org: string,
  shop: string,
  o: Order,
  profile: Fields,
  actor: string,
  role: string,
  answer: Fields,
) {
  if (
    !admin(role) ||
    !profile ||
    !answer.Token ||
    answer.Token !== signature(org, shop, o)
  )
    fail("Address or permissions changed. Refresh and review again.");
  const rule = classify(o);
  if (!rule.requiresReview || rule.classification === "CONFIRMED_PO_BOX")
    fail("Only ambiguous or special delivery addresses can be reviewed.");
  const decision = answer.Decision,
    explanation = answer.Reason?.trim();
  if (
    !["approve", "hold"].includes(decision) ||
    !explanation ||
    explanation.length < 8
  )
    fail("Choose a decision and explain it in at least eight characters.");
  const key = marker(org, shop, o.id);
  const group = ((s.reviews ??= {})[shop] ??= {});
  group[key] = {
    hash: answer.Token,
    decision: decision === "approve" ? "approve" : "hold",
    by: actor,
    time: new Date().toISOString(),
    profile: profileKey(profile),
    code: rule.code,
    explanation,
  };
  return (
    "address " +
    decision +
    " " +
    shop +
    " " +
    rule.code +
    " " +
    key.slice(0, 16)
  );
}
type Args = {
  ids: string[];
  shop: string;
  sender?: number;
  index?: number;
  template?: number;
  batch?: string;
  fields: Fields;
};
export function groups(a: Args, shops: string[]) {
  const groups = new Map<string, string[]>();
  for (const value of a.ids) {
    const parts = a.shop === "*" ? value.split("|") : [a.shop, value];
    if (parts.length !== 2 || !shops.includes(parts[0]) || !parts[1])
      fail("Store unavailable.");
    const [shop, id] = parts;
    const list = groups.get(shop) ?? [];
    list.push(id);
    groups.set(shop, list);
  }
  return groups;
}
export function choose(s: State, shop: string, role: string, a?: Args) {
  const assigned = s.defaults?.[shop];
  const explicit =
    a?.shop !== "*" && a
      ? { template: a.template, sender: a.sender, index: a.index }
      : {};
  if (
    !admin(role) &&
    assigned &&
    Object.entries(explicit).some(
      ([k, v]) => v !== undefined && v !== assigned[k as keyof typeof assigned],
    )
  )
    fail("Use the assigned store defaults.");
  if (a && (!admin(role) || a.shop === "*") && !assigned)
    fail("An administrator must configure store defaults first.");
  const selected = selection(s, shop, role, explicit);
  if (!selected) fail("Use a carrier template for this store.");
  return selected;
}
export function projection(
  s: State,
  org: string,
  shop: string,
  rows: Order[],
  combined: boolean,
) {
  const exported = new Set([
    ...s.history
      .filter((b) => b.shop === shop)
      .flatMap((b) => b.orders.map((o) => o.id)),
    ...retiredIds(
      s,
      org,
      shop,
      rows.map((o) => o.id),
    ),
  ]);
  const assignment = s.defaults?.[shop];
  const supportsBoxes =
    assignment !== undefined &&
    s.packages[assignment.index]?.["PO boxes"] === "Yes";
  const key = (id: string) => (combined ? scopedId(shop, id) : id);
  return {
    rows: rows.map((o) => ({
      ...forReview(reviewed(s, org, shop, o)),
      delivery: classify(o, supportsBoxes),
      id: key(o.id),
    })),
    exportedIds: rows.filter((o) => exported.has(o.id)).map((o) => key(o.id)),
  };
}
export async function exportFiles(
  s: State,
  org: string,
  actor: string,
  role: string,
  a: Args,
  source: Map<string, Order[]>,
) {
  const entries = new Map<string, Buffer>(),
    batches: Batch[] = [];
  const expected = groups(a, [...source.keys()]);
  if (!expected.size || a.ids.length !== new Set(a.ids).size)
    fail("Choose distinct orders.");
  for (const [shop, ids] of expected) {
    const chosen = source.get(shop) ?? [];
    const selected = choose(s, shop, role, a);
    const p = s.packages[selected.index],
      from = s.senders[selected.sender],
      t = s.templates[selected.template];
    if (
      !p ||
      !from ||
      !t ||
      chosen.length !== ids.length ||
      new Set(chosen.map((o) => o.id)).size !== ids.length ||
      chosen.some((o) => !ids.includes(o.id))
    )
      fail("Check orders, package, sender and template.");
    if (t.master && (!p["Number of packages"] || p["Dimension unit"] !== "in"))
      fail("Verify package count and inch dimensions.");
    if (
      !validMapping(t.map) ||
      mappingIssues(t.headers, t.map, t.fixed, t.master).length
    )
      fail("Review the required mappings in Excel templates.");
    const history = s.history.filter((b) => b.shop === shop),
      parent = history.find((b) => b.id === a.batch);
    const reason = a.fields.Reason?.trim(),
      mode = a.fields.Mode;
    if (
      a.batch &&
      (!admin(role) ||
        a.shop === "*" ||
        !parent ||
        parent.orders.length !== ids.length ||
        parent.orders.some((o) => !ids.includes(o.id)) ||
        !reason ||
        reason.length < 8 ||
        !["regenerate", "repeat"].includes(mode))
    )
      fail(
        "Review the exact previous batch and provide a reason of at least eight characters.",
      );
    const used = new Set([
      ...history.flatMap((b) => b.orders.map((o) => o.id)),
      ...retiredIds(s, org, shop, ids),
    ]);
    const checked = chosen.map((o) => reviewed(s, org, shop, o));
    for (const o of checked) {
      const check = status(
        o,
        p,
        used.has(o.id) && !parent,
        t.map.includes("email"),
      );
      if (check.reason) fail(o.number + " · " + check.reason);
    }
    const id = randomUUID();
    const capacity = t.master ? 850 : 1000;
    for (let start = 0; start < checked.length; start += capacity) {
      const file = await generate(
        t,
        checked.slice(start, start + capacity),
        from,
        p,
      );
      entries.set(
        shop + "-" + id + "-" + (1 + start / capacity) + ".xlsx",
        file,
      );
    }
    batches.push({
      id,
      shop,
      by: actor,
      time: new Date().toISOString(),
      orders: chosen.map(({ id, number }) => ({ id, number })),
      template: t.name,
      packageName: p.Name,
      senderName: from.Company,
      files: Math.ceil(chosen.length / capacity),
      parent: parent?.id,
      reason: parent ? reason : undefined,
      result: parent
        ? mode === "regenerate"
          ? "Regenerated"
          : "Re-exported"
        : "Exported",
    });
  }
  let file = entries.values().next().value!;
  const zip = entries.size > 1;
  if (zip) {
    const bundle = new JSZip();
    for (const [name, data] of entries) bundle.file(name, data);
    file = await bundle.generateAsync({ type: "nodebuffer" });
  }
  // Nothing is persisted or downloaded until all workbooks have succeeded.
  s.history.unshift(...batches);
  const audit = batches
    .map((b) =>
      [b.shop, b.id, "count=" + b.orders.length, b.result, b.parent ?? ""].join(
        " ",
      ),
    )
    .join(" / ");
  return {
    file,
    audit,
    response: new Response(new Uint8Array(file), {
      headers: {
        "Content-Type": zip
          ? "application/zip"
          : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Cache-Control": "private, no-store",
        "Content-Disposition":
          "attachment; filename=ShipFlow-" +
          batches[0].id +
          (zip ? ".zip" : ".xlsx"),
      },
    }),
  };
}
