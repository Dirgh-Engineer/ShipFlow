import Link from "next/link";
import { useState, useRef, useEffect } from "react";
import {
  ShoppingBag,
  Truck,
  CircleCheck,
  Mailbox,
  FileCheck2,
  TriangleAlert,
  Search,
  Download,
  ChevronLeft,
  ChevronRight,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { History, Overview } from "./reports";
import { admin, ship, status, Fields, badge } from "../lib/model";
import type { Data, Run } from "./client";
import { Button } from "./button";
export default function Orders({
  d,
  run,
  busy,
  page,
}: {
  d: Data;
  run: Run;
  busy: boolean;
  page: string;
}) {
  const [reason, explain] = useState(""),
    [mode, setMode] = useState("repeat"),
    [review, inspect] = useState("");
  const reviewDialog = useRef<HTMLDialogElement>(null);
  const combined = d.shop === "*",
    batch = d.preview,
    defaults = d.defaults?.[d.shop];
  const [ids, pick] = useState<string[]>(() =>
      batch
        ? d.history.find((b) => b.id === batch)?.orders.map((o) => o.id) || []
        : [],
    ),
    [filter, set] = useState<Fields>({}),
    [offset, move] = useState(0),
    [more, expand] = useState(false),
    [index, pack] = useState(defaults?.index ?? 0),
    [sender, from] = useState(defaults?.sender ?? 0),
    [template, map] = useState(defaults?.template ?? 0);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (batch) dialog.current?.showModal();
  }, [batch]);
  const p = d.packages[index],
    can = ship(d.role),
    used = new Set(d.exportedIds);
  const carrier = d.templates[template],
    needsEmail = carrier?.needsEmail ?? true;
  const rows = d.rows.map((o) => {
    const setting = combined
      ? d.defaults?.[o.shop!]
      : { index, template, sender };
    const profile = setting && d.packages[setting.index];
    const current = setting && d.templates[setting.template];
    const check = status(
      o,
      profile,
      used.has(o.id) && !batch,
      current?.needsEmail ?? true,
    );
    const incomplete =
      check.reason === "Check address" ||
      !!(current?.needsEmail ? o.contactIssue : o.phoneIssue);
    if ((combined && !setting) || (!admin(d.role) && !defaults && !combined)) {
      check.reason = "Check store defaults";
      check.label = "Review";
    }
    return { ...o, ...check, setting, incomplete, tag: badge(check.reason) };
  });
  const inspected = rows.find((o) => o.id === review);
  const selected = new Set(ids),
    chosen = rows.filter((o) => selected.has(o.id));
  const blocked = chosen.filter((o) => o.reason),
    missing = ids.length - chosen.length;
  const groups = [...new Set(chosen.map((o) => o.shop!))].map((store) => {
    const pref = combined ? d.defaults?.[store] : { index, sender, template };
    const count = chosen.filter((o) => o.shop === store).length;
    return {
      store,
      count,
      profile: pref && d.packages[pref.index],
      from: pref && d.senders[pref.sender],
      sheet: pref && d.templates[pref.template],
    };
  });
  const errors = [
    missing > 0 && "Some orders are no longer available.",
    ...groups.flatMap(({ profile, from, sheet, store }) => [
      (!profile || !from || !sheet) && "Complete export defaults for " + store,
      sheet?.master &&
        (profile?.["Dimension unit"] !== "in" ||
          !profile["Number of packages"]) &&
        "Verify package count and inch dimensions for " + store,
    ]),
    ...blocked.map((o) => o.number + " · " + o.reason),
  ].filter(Boolean);
  const stats = [
    ["Total orders", ShoppingBag, rows.length, "blue"],
    ["Eligible", CircleCheck, rows.filter((o) => !o.reason).length, "green"],
    ["Confirmed PO Box", Mailbox, rows.filter((o) => o.po).length, "red"],
    [
      "Suspected PO Box",
      Mailbox,
      rows.filter((o) => o.delivery.classification === "SUSPECTED_PO_BOX")
        .length,
      "orange",
    ],
    [
      "Special delivery",
      Truck,
      rows.filter(
        (o) => o.delivery.classification === "SPECIAL_DELIVERY_ADDRESS",
      ).length,
      "orange",
    ],
    ["Already exported", FileCheck2, used.size, "purple"],
    [
      "Needs review",
      TriangleAlert,
      rows.filter((o) => o.label === "Review").length,
      "orange",
    ],
  ] as const;
  const filtered = rows.filter(
    (o) =>
      (o.number + " " + o.customer)
        .toLowerCase()
        .includes(filter.search?.toLowerCase() || "") &&
      (!filter.start || o.date >= filter.start) &&
      (!filter.end || o.date <= filter.end) &&
      (!filter.payment || filter.payment === o.payment) &&
      (!filter.fulfillment || filter.fulfillment === o.fulfillment) &&
      (!filter.label || filter.label === o.label) &&
      (!filter.delivery ||
        o.delivery.classification === filter.delivery ||
        (filter.delivery === "missing" && o.incomplete) ||
        (filter.delivery === "used" && used.has(o.id)) ||
        (filter.delivery === "cancelled" && o.cancelled)),
  );
  const excluded = filtered.filter((o) => o.reason).length + missing;
  const eligible = filtered.filter((o) => !o.reason).map((o) => o.id);
  const update = (key: string, value: string) => {
    set({ ...filter, [key]: value });
    move(0);
    pick([]);
  };
  const profiles = !combined && (
    <div className="profiles">
      {[
        d.packages.map((x) => x.Name),
        d.senders.map((x) => x.Company),
        d.templates.map((x) => x.name),
      ].map((items, i) => (
        <label key={i}>
          {["Package", "Sender", "Template"][i]}
          <select
            disabled={!admin(d.role)}
            value={[index, sender, template][i]}
            onChange={(e) => {
              [pack, from, map][i](+e.target.value);
              if (i !== 1 && !batch && !dialog.current?.open)
                pick(
                  ids.filter((id) => {
                    const o = rows.find((r) => r.id === id);
                    return (
                      o &&
                      !status(
                        o,
                        i === 0 ? d.packages[+e.target.value] : p,
                        used.has(id),
                        i === 2
                          ? d.templates[+e.target.value]?.needsEmail
                          : needsEmail,
                      ).reason
                    );
                  }),
                );
            }}
          >
            {items.length ? (
              items.map((x, j) => (
                <option
                  key={j}
                  value={j}
                  disabled={
                    i === 2 && j === 0 && !!defaults?.template && !admin(d.role)
                  }
                >
                  {x}
                </option>
              ))
            ) : (
              <option>Set up profile</option>
            )}
          </select>
        </label>
      ))}
    </div>
  );
  const all = eligible.length > 0 && ids.length === eligible.length;
  if (!can)
    return (
      <section className="card pad">
        <h2>Shipping activity</h2>
        <p>
          {d.exportCount} export batches for this store. Your Viewer role hides
          order and recipient details. Contact your administrator if you prepare
          shipments.
        </p>
      </section>
    );
  if (!d.shop)
    return !admin(d.role) ? (
      <p className="card pad">No assigned stores. Contact the owner.</p>
    ) : (
      <Link prefetch={false} className="text-blue-600" href="/stores">
        Connect Shopify Store
      </Link>
    );
  return (
    <>
      {page === "history" ? (
        <History
          d={d}
          busy={busy}
          onReview={(b) => {
            explain("");
            setMode("repeat");
            if (batch === b.id) dialog.current?.showModal();
            else run("load", { shop: b.shop, batch: b.id });
          }}
        />
      ) : (
        <>
          <div className="stats">
            {stats.map(([name, Icon, count, color]) => (
              <section className="card metric" key={name}>
                <div className={color}>
                  <Icon />
                </div>
                <div>
                  {name}
                  <strong>{count}</strong>
                </div>
              </section>
            ))}
          </div>
          {page === "dashboard" && <Overview d={d} />}
          <section className="card orders">
            <div className="between tools">
              <div className="row">
                <h2>Shipping orders</h2>
                <span className="count">{filtered.length}</span>
              </div>
              <div className="row">
                <button
                  className="link"
                  disabled={!can}
                  onClick={() => pick(ids.length ? [] : eligible)}
                >
                  {ids.length ? "Clear selection" : "Select all eligible"}
                </button>
                <Button
                  disabled={!can || busy || (!ids.length && !eligible.length)}
                  onClick={() => {
                    if (!ids.length) pick(eligible);
                    dialog.current?.showModal();
                  }}
                >
                  <Download />
                  Export Excel{ids.length ? " (" + ids.length + ")" : ""}
                </Button>
              </div>
            </div>
            <div className="row filters">
              <div className="search">
                <Search />
                <input
                  placeholder="Search order number or name"
                  aria-label="Search order number or customer name"
                  value={filter.search || ""}
                  onChange={(e) => update("search", e.target.value)}
                />
              </div>
              {(["payment", "fulfillment", "label"] as const).map((k, i) => (
                <select
                  key={k}
                  aria-label={k}
                  value={filter[k] || ""}
                  onChange={(e) => update(k, e.target.value)}
                >
                  <option value="">
                    {["Payment status", "Fulfillment status", "Eligibility"][i]}
                  </option>
                  {Array.from(new Set(rows.map((o) => o[k]))).map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              ))}
              <select
                aria-label="Delivery checks"
                value={filter.delivery || ""}
                onChange={(e) => update("delivery", e.target.value)}
              >
                <option value="">Delivery checks</option>
                <option value="CONFIRMED_PO_BOX">Confirmed PO Box</option>
                <option value="SUSPECTED_PO_BOX">Suspected PO Box</option>
                <option value="SPECIAL_DELIVERY_ADDRESS">
                  Special delivery
                </option>
                <option value="missing">Missing information</option>
                <option value="used">Already exported</option>
                <option value="cancelled">Cancelled</option>
              </select>
              <Button
                variant="outline"
                aria-expanded={more}
                onClick={() => expand(!more)}
              >
                <SlidersHorizontal />
                Filters
              </Button>
            </div>
            {more && (
              <div className="pad">
                <div className="row">
                  {["start", "end"].map((k) => (
                    <label key={k}>
                      {k === "start" ? "From" : "Through"}
                      <input
                        type="date"
                        value={filter[k] || ""}
                        onChange={(e) => update(k, e.target.value)}
                      />
                    </label>
                  ))}
                  <button
                    className="link"
                    onClick={() => {
                      set({});
                      pick([]);
                      move(0);
                    }}
                  >
                    Reset filters
                  </button>
                </div>
                {profiles}
              </div>
            )}
            {(!p || !d.senders.length) && (
              <p className="pad">
                Add a{" "}
                <Link prefetch={false} className="link" href="/packages">
                  package
                </Link>{" "}
                and{" "}
                <Link prefetch={false} className="link" href="/senders">
                  sender
                </Link>{" "}
                before export.
              </p>
            )}
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>
                      <input
                        type="checkbox"
                        aria-label="Select all eligible orders"
                        disabled={!can}
                        checked={all}
                        onChange={() => pick(all ? [] : eligible)}
                      />
                    </th>
                    {[
                      "Order",
                      "Customer",
                      "Shipping address",
                      "Payment",
                      "Fulfillment",
                      "Eligibility",
                      "Export status",
                      "City",
                      "Province",
                      "Postal code",
                      "Country",
                      "Exclusion reason",
                      "Date",
                    ].map((x) => (
                      <th key={x}>{x}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {!filtered.length && (
                    <tr>
                      <td colSpan={14}>No orders match these filters.</td>
                    </tr>
                  )}
                  {filtered.slice(offset, offset + 10).map((o) => (
                    <tr
                      key={o.id}
                      className={ids.includes(o.id) ? "picked" : ""}
                    >
                      <td>
                        <input
                          aria-label={o.number}
                          type="checkbox"
                          disabled={!can || !!o.reason}
                          checked={ids.includes(o.id)}
                          onChange={(e) =>
                            pick(
                              e.target.checked
                                ? [...ids, o.id]
                                : ids.filter((x) => x !== o.id),
                            )
                          }
                        />
                      </td>
                      <td className="link">
                        {o.number}
                        <p>{o.shop}</p>
                      </td>
                      <td>
                        {o.customer || "—"}
                        {o.reason.startsWith("Check") && <p>{o.reason}</p>}
                      </td>
                      <td>
                        {o.address} {o.line2} {o.line3}
                        <p>
                          {o.city}, {o.province} {o.postal}
                        </p>
                      </td>
                      <td>
                        <span className={"pill " + o.payment}>{o.payment}</span>
                      </td>
                      <td>
                        <span className="pill amber">{o.fulfillment}</span>
                      </td>
                      <td>
                        <span className={"pill " + o.label}>
                          <i />
                          {o.tag}
                        </span>
                        {o.delivery.requiresReview &&
                          admin(d.role) &&
                          o.setting && (
                            <div>
                              <button
                                className="link"
                                onClick={() => {
                                  inspect(o.id);
                                  reviewDialog.current?.showModal();
                                }}
                              >
                                Review address
                              </button>
                            </div>
                          )}
                      </td>
                      <td>{used.has(o.id) ? "Exported" : "Not exported"}</td>
                      <td>{o.city}</td>
                      <td>{o.province}</td>
                      <td>{o.postal}</td>
                      <td>{o.country}</td>
                      <td>
                        {o.reason || "—"}
                        {o.delivery.classification !== "STANDARD_ADDRESS" && (
                          <p>{o.delivery.explanation}</p>
                        )}
                        {o.delivery.requiresReview && (
                          <p>
                            {o.held
                              ? "Review required"
                              : "Approved for this package"}{" "}
                          </p>
                        )}
                      </td>
                      <td>{o.date}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="between pagination">
              <p>
                {ids.length} selected · {filtered.length ? offset + 1 : 0}–
                {Math.min(offset + 10, filtered.length)} of {filtered.length}
              </p>
              <div className="row">
                <button
                  aria-label="Previous page"
                  disabled={!offset}
                  onClick={() => move(offset - 10)}
                >
                  <ChevronLeft />
                </button>
                {1 + offset / 10}
                <button
                  aria-label="Next page"
                  disabled={offset + 10 >= filtered.length}
                  onClick={() => move(offset + 10)}
                >
                  <ChevronRight />
                </button>
              </div>
            </div>
          </section>
        </>
      )}
      <dialog ref={reviewDialog} aria-label="Carrier review">
        {inspected && (
          <form
            key={inspected.id}
            onSubmit={(e) => {
              e.preventDefault();
              const fields = Object.fromEntries(new FormData(e.currentTarget));
              reviewDialog.current?.close();
              run("review", {
                shop: inspected.shop,
                index: inspected.setting?.index,
                ids: [combined ? inspected.id.split("|")[1] : inspected.id],
                fields: { ...fields, Token: inspected.reviewToken },
              });
            }}
          >
            <h2>Carrier compatibility · {inspected.number}</h2>
            <p>
              {inspected.shop} ·{" "}
              {d.packages[inspected.setting?.index ?? 0]?.Name}
            </p>
            <strong>
              {inspected.address} {inspected.line2} {inspected.line3} ·{" "}
              {inspected.city} {inspected.province} {inspected.postal}{" "}
              {inspected.country}
            </strong>
            <p>
              {inspected.delivery.explanation} · {inspected.delivery.pattern}
            </p>
            <label>
              Decision
              <select required name="Decision" defaultValue="">
                <option disabled value="">
                  Choose a decision
                </option>
                <option value="hold">Keep on hold</option>
                <option value="approve">
                  I verified that the carrier accepts this address
                </option>
              </select>
            </label>
            <label>
              Explanation without customer details
              <input required minLength={8} maxLength={200} name="Reason" />
            </label>
            <Button disabled={busy}>Save review</Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => reviewDialog.current?.close()}
            >
              Cancel
            </Button>
          </form>
        )}
      </dialog>
      <dialog ref={dialog}>
        <div className="between">
          <h2>
            {batch ? "Approve re-export" : "Preview export"} · {ids.length}
          </h2>
          <button aria-label="Close" onClick={() => dialog.current?.close()}>
            <X />
          </button>
        </div>
        <p>
          <strong>{combined ? "Assigned stores" : d.shop}</strong> ·{" "}
          {ids.length} selected · {excluded} excluded or needing review in
          current results
        </p>
        {profiles}
        {errors.map((x, i) => (
          <p role="alert" key={i}>
            {x}
          </p>
        ))}
        <p>
          {filtered.filter((o) => o.po).length} confirmed postal boxes ·{" "}
          {filtered.filter((o) => o.incomplete).length} incomplete ·{" "}
          {filtered.filter((o) => o.held).length} awaiting review
        </p>
        {groups.map(({ profile, sheet, from, store, count }) => (
          <div className="summary-strip" key={store}>
            <strong>
              {store} · {count} selected
            </strong>
            <p>
              {sheet?.name} · {from?.Company} · {profile?.Name}
            </p>
            {profile && (
              <p>
                {profile["Number of packages"]} package(s) · {profile.Weight}{" "}
                {profile["Weight unit"]} · {profile.Length} × {profile.Width} ×{" "}
                {profile.Height} {profile["Dimension unit"]} ·{" "}
                {profile.Description}
              </p>
            )}
            {sheet?.master && count > 850 && (
              <p>
                Split into {Math.ceil(count / 850)} spreadsheets in one ZIP
                file.
              </p>
            )}
            {!!sheet?.warnings?.length && (
              <p role="status">
                Verify carrier requirements. Blank columns —{" "}
                {sheet.warnings.join(", ")}.
              </p>
            )}
          </div>
        ))}
        {batch && (
          <>
            <p role="alert">
              Duplicate shipment risk. Regenerated files use current addresses
              and profiles and may differ from the original.
            </p>
            <label>
              Purpose
              <select value={mode} onChange={(e) => setMode(e.target.value)}>
                <option value="repeat">Authorize repeat shipment</option>
                <option value="regenerate">Regenerate a file only</option>
              </select>
            </label>
            <label>
              Reason without customer details
              <input
                required
                value={reason}
                minLength={8}
                maxLength={200}
                onChange={(e) => explain(e.target.value)}
              />
            </label>
          </>
        )}
        <p>
          Verify package details and contents. Downloaded files contain personal
          information and are unencrypted. Save only to approved storage and
          delete after use.
        </p>
        <div className="preview">
          {chosen.map((o) => (
            <div key={o.id} className="step">
              {o.shop} · {o.number} · {o.customer} · {o.address} {o.line2}{" "}
              {o.line3}, {o.city} {o.province} {o.postal}, {o.country}
            </div>
          ))}
        </div>
        <Button
          disabled={
            busy ||
            !ids.length ||
            !!errors.length ||
            (!!batch && reason.trim().length < 8)
          }
          onClick={() => {
            dialog.current?.close();
            run("export", {
              ids,
              index,
              sender,
              template,
              batch,
              fields: { Mode: mode, Reason: reason },
            });
          }}
        >
          <Download />
          {batch
            ? mode === "repeat"
              ? "Confirm re-export"
              : "Confirm regeneration"
            : "Confirm · Download Excel"}
        </Button>
        <Button variant="outline" onClick={() => dialog.current?.close()}>
          Cancel
        </Button>
      </dialog>
    </>
  );
}
