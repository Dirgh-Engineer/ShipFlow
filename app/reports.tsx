import { useState } from "react";
import { admin, businessDay, type Batch, type Fields } from "../lib/model";
import type { Data } from "./client";
import { Button } from "./button";
import { historyGroups } from "../lib/reporting";

const clock = (at: string) =>
  new Date(at).toLocaleTimeString("en-CA", {
    timeZone: "America/Vancouver",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
const title = (date: string) =>
  new Date(date + "-01T12:00Z").toLocaleDateString("en-CA", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
export function History({
  d,
  busy,
  onReview,
}: {
  d: Data;
  busy: boolean;
  onReview: (b: Batch) => void;
}) {
  const [filter, set] = useState<Fields>({});
  const months = historyGroups(d.history, filter);
  const change = (key: string, v: string) => set({ ...filter, [key]: v });
  return (
    <section className="card pad">
      <h2>Shipment records</h2>
      <p>
        Pacific time · Totals include regenerated and repeat files, which may
        represent the same shipment.
      </p>
      <div className="gridform">
        <label>
          Order number
          <input
            type="search"
            value={filter.order || ""}
            onChange={(e) => change("order", e.target.value)}
          />
        </label>
        {(["start", "end"] as const).map((k) => (
          <label key={k}>
            {k === "start" ? "From" : "Through"}
            <input
              type="date"
              value={filter[k] || ""}
              onChange={(e) => change(k, e.target.value)}
            />
          </label>
        ))}
        {(["shop", "by", "result"] as const).map((k, i) =>
          k === "by" && !admin(d.role) ? null : (
            <label key={k}>
              {["Store", "Employee", "Export status"][i]}
              <select
                value={filter[k] || ""}
                onChange={(e) => change(k, e.target.value)}
              >
                <option value="">All</option>
                {Array.from(new Set(d.history.map((b) => b[k]))).map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
          ),
        )}
      </div>
      <button className="link" onClick={() => set({})}>
        Reset filters
      </button>
      {!months.length && (
        <p>No matching exports. Try a different date or store.</p>
      )}
      {months.map((m) => (
        <section key={m.month} className="month">
          <h3>{title(m.month)}</h3>
          <p>
            {m.batches} batches · {m.count} shipments
          </p>
          {m.days.map((day) => (
            <details key={day.date} className="day">
              <summary>
                {day.date} · {day.list.length} exports · {day.count} orders
              </summary>
              {day.list.map((b) => (
                <div className="step" key={b.id}>
                  <div className="between">
                    <strong>
                      {clock(b.time)} · {b.shop}
                    </strong>
                    <span
                      className={
                        "pill " +
                        (b.result === "Exported" ? "Eligible" : "amber")
                      }
                    >
                      {b.result === "Exported" ? "Original export" : b.result}
                    </span>
                  </div>
                  <p>
                    {b.orders.length} orders · {b.by} · {b.template} ·{" "}
                    {b.packageName || "Package not recorded"} · {b.files ?? 1}{" "}
                    file(s)
                  </p>
                  <p>Batch {b.id}</p>
                  {b.parent && (
                    <p>
                      Source batch {b.parent} · {b.reason}
                    </p>
                  )}
                  <p>{b.orders.map((o) => o.number).join(", ")}</p>
                  {admin(d.role) && (
                    <Button
                      disabled={
                        busy || !b.orders.length || !d.stores.includes(b.shop)
                      }
                      onClick={() => onReview(b)}
                    >
                      {d.stores.includes(b.shop)
                        ? "Review re-export"
                        : "Store disconnected"}
                    </Button>
                  )}
                </div>
              ))}
            </details>
          ))}
        </section>
      ))}
    </section>
  );
}

export function Audit({ d }: { d: Data }) {
  const [search, set] = useState("");
  return (
    <section className="card pad">
      <h2>Operational audit</h2>
      <p>Recent workspace events · Pacific time</p>
      <input
        placeholder="Filter events"
        aria-label="Filter events"
        onChange={(e) => set(e.target.value)}
      />
      {d.audit
        .filter((x) => x.toLowerCase().includes(search.toLowerCase()))
        .map((line, i) => {
          const [time, ...parts] = line.split(" ");
          return (
            <p key={i} className="step">
              <strong>
                {businessDay(time)} · {clock(time)}
              </strong>
              <br />
              {parts.join(" ")}
            </p>
          );
        })}
      {!d.audit.length && <p>No events yet.</p>}
      <h3>Address decisions</h3>
      {d.reviewLog?.map((r, i) => (
        <p key={i}>
          {businessDay(r.time)} {clock(r.time)} · {r.shop} · {r.by} · {r.code} ·{" "}
          {r.decision} · {r.explanation}
        </p>
      ))}
    </section>
  );
}
export function Overview({ d }: { d: Data }) {
  const rows = d.activity ?? [],
    now = new Date(),
    today = businessDay(now.toISOString()),
    month = today.slice(0, 7);
  const totals = new Map<string, number>();
  const stores = new Map(
    d.stores.filter((k) => d.shop === "*" || k === d.shop).map((s) => [s, 0]),
  );
  let daily = 0,
    monthly = 0;
  for (const b of rows) {
    const day = businessDay(b.time);
    if (day === today) daily++;
    if (day.startsWith(month)) monthly++;
    if (b.result !== "Exported") continue;
    for (const period of [day, day.slice(0, 7)])
      totals.set(period, (totals.get(period) || 0) + b.count);
    if (day.startsWith(month))
      stores.set(b.shop, (stores.get(b.shop) || 0) + b.count);
  }
  const days = Array.from({ length: 7 }, (_, i) =>
    new Date(Date.parse(today + "T12:00Z") - (6 - i) * 86400000)
      .toISOString()
      .slice(0, 10),
  );
  const months = Array.from({ length: 3 }, (_, i) =>
    new Date(Date.UTC(+month.slice(0, 4), +month.slice(5) - 3 + i, 1))
      .toISOString()
      .slice(0, 7),
  );
  const bars = (dates: string[]) => {
    const max = Math.max(1, ...dates.map((day) => totals.get(day) ?? 0));
    return (
      <div className="trend">
        {dates.map((day) => (
          <div
            key={day}
            title={day + " · " + (totals.get(day) ?? 0) + " original orders"}
          >
            <b>{totals.get(day) ?? 0}</b>
            <meter aria-label={day} max={max} value={totals.get(day) ?? 0} />
            <small>
              {day.length === 7 ? title(day).slice(0, 3) : day.slice(5)}
            </small>
          </div>
        ))}
      </div>
    );
  };
  return (
    <section className="overview">
      <div className="card">
        <h3>Original shipments</h3>
        <p>Last seven days · Pacific time</p>
        {bars(days)}
      </div>
      <div className="card">
        <h3>Monthly shipments</h3>
        <p>Retained original exports</p>
        {bars(months)}
      </div>
      <div className="card">
        <h3>Export activity</h3>
        <p>
          {daily} batches today · {monthly} this month
        </p>
        {[...stores].map(([s, n]) => (
          <div key={s} className="between">
            <span>{s.split(".")[0]}</span>
            <strong>{n} orders</strong>
          </div>
        ))}
        {rows.slice(0, 2).map((b, i) => (
          <small key={i}>
            {businessDay(b.time)} · {b.by} · {b.result} {b.count}
          </small>
        ))}
        {!rows.length && <p>No exports yet.</p>}
      </div>
    </section>
  );
}
