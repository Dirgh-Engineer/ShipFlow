"use client";
import Link from "next/link";
import { useState, useEffect, useRef, FormEvent } from "react";
import Image from "next/image";
import {
  LayoutDashboard,
  Store,
  ClipboardList,
  FileSpreadsheet,
  History,
  Package,
  Truck,
  Users,
  Settings,
  LogOut,
  Menu,
  X,
  RefreshCw,
  ChevronDown,
  Plus,
  ShieldCheck,
  ScrollText,
  PanelLeft,
} from "lucide-react";
import {
  State,
  Fields,
  Order,
  admin,
  pack,
  sender,
  columns,
  ship,
  validMapping,
} from "../lib/model";
import { Button } from "./button";
import Orders from "./orders";
import {
  apiRequest,
  AuthPanel,
  StaffManager,
  SecurityPanel,
} from "./auth-panel";
import type { EmployeeSummary } from "../lib/authz";
import { Audit } from "./reports";
import { recognize, mappingIssues } from "../lib/mapping";
export type Data = Omit<State, "stores" | "staff" | "reviews"> & {
  syncWarning?: string;
  staff?: EmployeeSummary[];
  reviewLog?: {
    shop: string;
    decision: string;
    time: string;
    code: string;
    by: string;
    explanation: string;
  }[];
  activity?: {
    time: string;
    shop: string;
    count: number;
    by: string;
    result: string;
  }[];
  stores: string[];
  allowedShop: string;
  id: string;
  email: string;
  orgs: string[];
  role: string;
  version: number;
  shop: string;
  rows: Order[];
  exportedIds: string[];
  exportCount: number;
  preview?: string;
};
export type Run = (action: string, params?: object) => Promise<void>;
const nav = [
  ["dashboard", "Dashboard", LayoutDashboard, "Operations"],
  ["orders", "Shipping orders", ClipboardList, "Operations"],
  ["history", "Export history", History, "Operations"],
  ["stores", "Connected stores", Store, "Configuration"],
  ["templates", "Excel templates", FileSpreadsheet, "Configuration"],
  ["packages", "Package settings", Package, "Configuration"],
  ["senders", "Sender profiles", Truck, "Configuration"],
  ["employees", "Employee management", Users, "Administration"],
  ["audit", "Audit logs", ScrollText, "Administration"],
  ["security", "Security settings", ShieldCheck, "Administration"],
  ["account", "My account", Settings, "Account"],
] as const;
function permitted(page: string, role: string) {
  if (page === "security") return role === "Owner";
  if (
    [
      "employees",
      "stores",
      "templates",
      "packages",
      "senders",
      "audit",
    ].includes(page)
  )
    return admin(role);
  return true;
}
const titles: Fields = {
  login: "Welcome back",
  register: "Activate invitation",
  forgot: "Reset your password",
  privacy: "Privacy policy · Draft",
  terms: "Terms of service · Draft",
};
function Logo() {
  return (
    <Link prefetch={false} href="/" className="logo">
      <Image unoptimized src="/icon.svg" width={35} height={35} alt="" />
      ShipFlow
    </Link>
  );
}
const footer = (
  <footer>
    <Link prefetch={false} href="/privacy">
      Privacy draft
    </Link>{" "}
    ·{" "}
    <Link prefetch={false} href="/terms">
      Terms draft
    </Link>
  </footer>
);
async function call(action: string, params: object = {}) {
  const r = await apiRequest({ action, ...params });
  if (
    r.ok &&
    /spreadsheet|application\/zip/.test(r.headers.get("content-type") || "")
  ) {
    const url = URL.createObjectURL(await r.blob()),
      link = document.createElement("a");
    link.href = url;
    link.download = r.headers.get("content-disposition")!.split("=")[1];
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    return { download: true };
  }
  const json = await r.json();
  if (!r.ok) {
    const p = params as { page?: string; settings?: boolean };
    if (
      action === "load" &&
      p.settings === false &&
      (p.page === "orders" || p.page === "dashboard") &&
      /^(Shopify |Reconnect with read_orders only\.)/.test(json.error)
    ) {
      // Request the same authorized workspace without fetching order data.
      const fallback = await apiRequest({ ...params, action, settings: true });
      const workspace = await fallback.json();
      if (!fallback.ok) throw Error(workspace.error);
      return {
        ...workspace,
        rows: [],
        exportedIds: [],
        syncWarning: json.error,
      };
    }
    throw Error(json.error);
  }
  return json;
}
function fields(e: FormEvent<HTMLFormElement>) {
  e.preventDefault();
  return Object.fromEntries(new FormData(e.currentTarget)) as Fields;
}
export default function Client({
  page,
  demo,
  resume,
}: {
  resume: boolean;
  page: string;
  demo: boolean;
}) {
  const [data, set] = useState<Data>(),
    [message, msg] = useState(""),
    [busy, wait] = useState(false),
    [collapsed, collapse] = useState(false),
    [menu, toggle] = useState(false),
    [time, synced] = useState(""),
    [edit, editTemplate] = useState<number>(),
    [mapping, remap] = useState<string[]>([]),
    [fixed, setFixed] = useState<string[]>([]),
    [master, setMaster] = useState(false),
    [headers, inspect] = useState<string[]>([]),
    [file, upload] = useState("");
  const [resuming, checking] = useState(resume);
  useEffect(() => {
    if (!resume) return;
    let active = true;
    void Promise.resolve().then(async () => {
      if (!active) return;
      try {
        const result = await call("resume");
        if (active && result.authenticated) {
          location.replace("/dashboard");
          return;
        }
      } catch {
        /* Invalid sessions return to the standard sign-in flow. */
      }
      if (active) checking(false);
    });
    return () => {
      active = false;
    };
  }, [resume]);
  const pending = useRef(false);
  const [revision, bump] = useState(0);
  const current = nav.find((x) => x[0] === page);
  const run: Run = async (action, params = {}) => {
    if (pending.current) return;
    pending.current = true;
    wait(true);
    msg("");
    try {
      const res = await call(action, {
        page,
        settings: !["orders", "dashboard"].includes(page),
        version: data?.version,
        org: data?.id,
        shop: data?.shop,
        ...params,
      });
      if (res.url) {
        location.assign(res.url);
        return;
      }
      if (res.message) {
        msg(res.message);
        return;
      }
      if (res.headers) {
        editTemplate(undefined);
        inspect(res.headers);
        remap(res.headers.map(recognize));
        setFixed(res.headers.map(() => ""));
        setMaster(res.master);
        return;
      }
      if (action === "template") {
        inspect([]);
        upload("");
      }
      const fresh =
        action === "load"
          ? res
          : await call("load", {
              page,
              settings: !["orders", "dashboard"].includes(page),
              org: data?.id,
              shop: res.shop ?? data?.shop,
            });
      set(fresh);
      bump((x) => x + 1);
      synced(
        fresh.syncWarning
          ? ""
          : new Date().toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            }),
      );
      if (action !== "load")
        msg(res.download ? "Workbook downloaded." : "Changes saved.");
    } catch (e) {
      const m = e instanceof Error ? e.message : "Request failed.";
      if (
        action === "logout" ||
        m === "Access denied" ||
        m === "Sign in required"
      )
        set(undefined);
      if (m === "Sign in required")
        location.replace(new URL("/login", location.origin));
      else
        msg(
          action === "export"
            ? m + " Check export history before retrying."
            : m,
        );
    } finally {
      pending.current = false;
      wait(false);
    }
  };
  useEffect(() => {
    if (!current) return;
    let active = true;
    void Promise.resolve()
      .then(() => (active ? run("load") : undefined))
      .then(() => {
        if (active && location.search.includes("failed"))
          msg("Shopify authorization failed. Try connecting again.");
      });
    return () => {
      active = false;
    };
    // Initial request uses the page's original session only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current]);
  const notice = (
    <>
      {busy && <div className="progress" role="status" aria-label="Loading" />}
      {message && (
        <div className="notice" role="alert">
          {message}
          <button onClick={() => msg("")} aria-label="Dismiss">
            <X />
          </button>
        </div>
      )}
    </>
  );
  if (resuming)
    return (
      <p role="status" className="pad">
        Checking your session…
      </p>
    );
  if (!current)
    return (
      <div className="public">
        {notice}
        <header>
          <Logo />
        </header>
        <section
          className={page === "privacy" ? "card disclosure" : "card auth"}
        >
          <h2>{titles[page]}</h2>
          {page === "privacy" ? (
            <>
              <p>
                This draft describes the current ShipFlow application. The
                operator’s identity, privacy contact, agreements, international
                transfer terms and final retention schedule still need review.
              </p>
              <h3>Preparing shipments</h3>
              <p>
                When authorized staff review or export orders, ShipFlow reads
                Shopify order identifiers, dates, cancellation, payment,
                fulfillment and shipping status, recipient names and shipping
                addresses, order email and shipping-address phone. Exports
                include email when mapped and phone for label preparation and
                delivery coordination. Staff see validation results on screen
                and both contacts in Excel when mapped. The purchaser and
                recipient may differ. We do not substitute the purchaser’s phone
                or use these contacts for marketing.
              </p>
              <p>
                Address and package rules can exclude orders from a spreadsheet.
                Staff can review the reasons, correct data at its source or
                arrange another shipping method. The app does not decide whether
                to accept a purchase, cancel an order or issue a refund.
              </p>
              <h3>Access and sharing</h3>
              <p>
                Owners, administrators and shipping employees can see recipient
                information for their assigned stores. Supabase provides account
                and database services. The application does not sell customer
                records, use them for advertising or send files directly to
                carriers.
              </p>
              <p>
                Merchants must confirm their authority to process an order,
                honor applicable customer preferences, restrict staff access and
                share downloads only with authorized recipients. Store
                authorization does not establish customer consent.
              </p>
              <h3>Storage and deletion</h3>
              <p>
                Recipient names, addresses, order emails and delivery phones are
                processed in memory and included in downloads. ShipFlow does not
                save generated workbooks or those recipient fields in export
                history. Downloaded spreadsheets are unencrypted. Protect them
                and delete them when no longer needed. Upload blank templates
                only.
              </p>
              <p>
                We store account and employee details, encrypted connection
                tokens, sender contacts, templates, package settings, export
                references and audit events. The workspace cleanup targets 90
                days for export records and 180 days for audit entries. A
                fingerprint of each expired order remains for duplicate
                prevention until redaction or workspace deletion. Scheduled
                cleanup, backups and closure procedures still need verification.
                Disconnecting a store removes its local connection, not all
                records.
              </p>
              <h3>Customer requests</h3>
              <p>
                Customers should contact the merchant who took the order for
                access, correction, objection or deletion. Merchants must check
                downloaded copies too. Shopify privacy requests require an
                operational webhook endpoint and staff follow-up.
              </p>
            </>
          ) : page === "terms" ? (
            <p>
              Use only stores you are authorized to manage. Verify all
              addresses, package details and carrier requirements before
              shipment. You are responsible for handling downloaded data
              securely. Billing, liability and jurisdiction terms are pending
              review.
            </p>
          ) : (
            <AuthPanel page={page} />
          )}
        </section>
      </div>
    );
  const d = data,
    manage = admin(d?.role || ""),
    owner = d?.role === "Owner",
    visible = nav.filter(([path]) => permitted(path, d?.role || ""));
  return (
    <div className={collapsed ? "compact-nav" : ""}>
      {notice}
      <aside className={menu ? "open" : ""}>
        <Logo />
        <button
          className="mobile"
          aria-label="Close menu"
          onClick={() => toggle(false)}
        >
          <X />
        </button>
        <nav>
          {visible.map(([path, label, Icon, group], i) => (
            <div key={path}>
              {visible[i - 1]?.[3] !== group && (
                <small>{group.toUpperCase()}</small>
              )}
              <Link
                aria-label={label}
                title={label}
                prefetch={false}
                className={page === path ? "active" : ""}
                href={"/" + path}
              >
                <Icon />
                <span>{label}</span>
              </Link>
            </div>
          ))}
        </nav>
        <div className="user">
          <div className="avatar">
            {demo ? "AM" : d?.email.slice(0, 2).toUpperCase()}
          </div>
          <div>
            {demo ? "Alex Morgan" : d?.email}
            <p>{d?.role}</p>
          </div>
          <button aria-label="Sign out" onClick={() => run("logout")}>
            <LogOut />
          </button>
        </div>
      </aside>
      <main>
        <header>
          <button
            className="mobile"
            aria-label="Open menu"
            onClick={() => toggle(true)}
          >
            <Menu />
          </button>
          <button
            className="collapse-nav"
            aria-label="Toggle sidebar"
            aria-expanded={!collapsed}
            onClick={() => collapse(!collapsed)}
          >
            <PanelLeft />
          </button>
          <div className="store">
            <Store />
            <select
              disabled={busy}
              aria-label="Store"
              value={d?.shop || ""}
              onChange={(e) => run("load", { shop: e.target.value })}
            >
              {d &&
                (d.stores.length > 1 || (manage && page === "history")) &&
                ["dashboard", "orders", "history"].includes(page) && (
                  <option value="*">
                    {manage && page === "history"
                      ? "All store history"
                      : "All assigned stores"}
                  </option>
                )}
              {d?.stores.length ? (
                d.stores.map((x) => (
                  <option key={x} value={x}>
                    {demo ? "Smoke2Snack" : x}
                  </option>
                ))
              ) : (
                <option>No store</option>
              )}
            </select>
            <ChevronDown />
          </div>
          {d?.shop && !d.syncWarning && d.stores.length > 0 && (
            <span className="connected">
              <i />
              {demo ? "Demo store" : "Connected"}
            </span>
          )}
          {demo && <small className="demo">DEMO MODE</small>}
          <Link
            prefetch={false}
            className="avatar"
            href="/account"
            aria-label="Account"
          >
            {demo ? "AM" : d?.email.slice(0, 2).toUpperCase()}
          </Link>
        </header>
        <article>
          <div className="between intro">
            <div>
              <h1>{current[1]}</h1>
              <p>
                {page === "dashboard"
                  ? "Review your orders and prepare shipping exports."
                  : page === "orders"
                    ? "Select eligible orders for your next shipment."
                    : demo
                      ? "Demo workspace · Fictional data"
                      : d?.shop}
              </p>
            </div>
            {["dashboard", "orders"].includes(page) && (
              <div className="row refresh">
                <span>Last synced {d?.shop ? time || "—" : "—"}</span>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => run("load")}
                >
                  <RefreshCw className={busy ? "animate-spin" : ""} />
                  Refresh orders
                </Button>
              </div>
            )}
          </div>
          {d && !permitted(page, d.role) ? (
            <section className="card pad">
              Access restricted.{" "}
              <Link className="link" href="/dashboard">
                Return to dashboard
              </Link>
            </section>
          ) : !d ? (
            <>
              <div className="skeleton" />
              {message && (
                <Link prefetch={false} href="/stores">
                  Manage connections
                </Link>
              )}
            </>
          ) : (
            <>
              {d.syncWarning && ["orders", "dashboard"].includes(page) ? (
                <section className="card pad" role="alert">
                  {d.syncWarning} Orders are unavailable until refresh succeeds.
                </section>
              ) : (
                ["orders", "dashboard", "history"].includes(page) && (
                  <Orders
                    key={
                      d.id +
                      d.shop +
                      d.version +
                      (d.preview || "") +
                      ":" +
                      revision
                    }
                    {...{ d, run, busy, page }}
                  />
                )
              )}
              {page === "stores" && (
                <section className="card pad">
                  {d.stores.map((x) => (
                    <div className="step" key={x + d.version}>
                      <div className="between">
                        {x}
                        <Button
                          variant="outline"
                          disabled={!manage || demo}
                          onClick={() =>
                            confirm(
                              "Remove local access? Also uninstall in Shopify to revoke the grant.",
                            ) && run("disconnect", { shop: x })
                          }
                        >
                          Disconnect
                        </Button>
                      </div>
                      {manage && (
                        <form
                          onSubmit={(e) => {
                            const v = fields(e);
                            run("defaults", {
                              shop: x,
                              index: +v.index,
                              sender: +v.sender,
                              template: +v.template,
                            });
                          }}
                        >
                          <h3>Export defaults</h3>
                          <div className="gridform">
                            {(["template", "sender", "index"] as const).map(
                              (k, i) => {
                                const options = [
                                  d.templates.map((t) => t.name),
                                  d.senders.map((t) => t.Company),
                                  d.packages.map((t) => t.Name),
                                ][i];
                                return (
                                  <label key={k}>
                                    {
                                      [
                                        "Default template",
                                        "Default sender",
                                        "Default package",
                                      ][i]
                                    }
                                    <select
                                      required
                                      name={k}
                                      defaultValue={d.defaults?.[x]?.[k] ?? ""}
                                    >
                                      <option value="" disabled>
                                        {options.length
                                          ? "Choose a profile"
                                          : "Create a profile first"}
                                      </option>
                                      {options.map((v, j) => (
                                        <option key={j} value={j}>
                                          {v}
                                        </option>
                                      ))}
                                    </select>
                                  </label>
                                );
                              },
                            )}
                          </div>
                          <Button
                            disabled={
                              busy || !d.packages.length || !d.senders.length
                            }
                          >
                            Save defaults
                          </Button>
                        </form>
                      )}
                    </div>
                  ))}
                  {manage && (
                    <form onSubmit={(e) => run("connect", fields(e))}>
                      <p>
                        ShipFlow reads order details, recipient names and
                        delivery addresses, order emails and recipient phones
                        for required carrier labels, shipping checks and Excel
                        downloads. Authorized shipping staff can access this
                        information. Review{" "}
                        <Link href="/privacy">data use and retention</Link>{" "}
                        before connecting.
                      </p>
                      <label>
                        Shopify domain
                        <input
                          required
                          name="shop"
                          maxLength={80}
                          autoCapitalize="none"
                          spellCheck={false}
                          list="approved-stores"
                          placeholder="store-name.myshopify.com"
                        />
                        <datalist id="approved-stores">
                          {d.allowedShop
                            .split(",")
                            .filter(Boolean)
                            .map((x) => (
                              <option key={x} value={x.trim()} />
                            ))}
                        </datalist>
                      </label>
                      <Button disabled={busy}>
                        <Plus />
                        Connect Shopify Store
                      </Button>
                    </form>
                  )}
                </section>
              )}
              {["packages", "senders"].includes(page) && (
                <Profiles
                  packageMode={page === "packages"}
                  {...{ d, run, manage }}
                />
              )}
              {page === "employees" && manage && <StaffManager d={d} />}
              {page === "security" && owner && <SecurityPanel />}
              {page === "audit" && manage && <Audit d={d} />}
              {page === "templates" && (
                <section className="card pad">
                  {d.templates.map((t, i) => (
                    <details key={i}>
                      <summary>
                        {t.name} · {t.map.length} columns
                      </summary>
                      {!validMapping(t.map) && ship(d.role) && (
                        <p>
                          Upload a replacement with order number and recipient
                          phone mapped before exporting.
                        </p>
                      )}
                      {t.headers.map((x, j) => (
                        <p key={j}>
                          {x} →{" "}
                          {t.map[j] === "fixed"
                            ? "Fixed Value · " + (t.fixed?.[j] ?? "configured")
                            : t.map[j] || "Skip"}
                        </p>
                      ))}
                      {manage && i > 0 && (
                        <Button
                          variant="outline"
                          onClick={() => {
                            editTemplate(i);
                            inspect(t.headers);
                            remap(t.map);
                            setFixed(t.fixed ?? t.headers.map(() => ""));
                            setMaster(!!t.master);
                            upload("");
                          }}
                        >
                          Edit mappings
                        </Button>
                      )}
                    </details>
                  ))}
                  {manage && (
                    <>
                      <h2>Upload a template</h2>
                      <p>
                        One blank .xlsx sheet, up to 1 MB. Headers in row 1,
                        optional styles in row 2. The exact website order
                        11_19.xlsx master is also supported. Its shipment rows
                        are cleared in this browser before upload. No links or
                        formulas. Map order number and recipient phone once. Map
                        email only when required. Use fixed values only for
                        verified constants, never customer details.
                      </p>
                      <input
                        aria-label="Excel file"
                        type="file"
                        accept=".xlsx"
                        disabled={busy}
                        onChange={async (e) => {
                          const f = e.target.files?.[0];
                          e.target.value = "";
                          inspect([]);
                          if (
                            !f ||
                            f.size > 1000000 ||
                            !f.name.endsWith(".xlsx")
                          )
                            return msg("Choose an .xlsx file under 1 MB.");
                          let source: Blob = f;
                          try {
                            const {
                              digest,
                              referenceHash,
                              blankHash,
                              sanitizeMaster,
                            } = await import("../lib/blank.mjs");
                            const bytes = await f.arrayBuffer(),
                              hash = await digest(bytes);
                            if (hash === referenceHash)
                              source = new Blob([
                                new Uint8Array(await sanitizeMaster(bytes)),
                              ]);
                            else if (
                              /^website order 11_19/i.test(f.name) &&
                              hash !== blankHash
                            )
                              throw Error();
                          } catch {
                            return msg(
                              "Use the unmodified reference or the prepared blank copy.",
                            );
                          }
                          const reader = new FileReader();
                          reader.onload = () => {
                            const data = String(reader.result).split(",")[1];
                            upload(data);
                            run("inspect", { data });
                          };
                          reader.readAsDataURL(source);
                        }}
                      />
                      {!!headers.length && (
                        <form
                          onSubmit={(e) => {
                            const f = fields(e);
                            run("template", {
                              edit,
                              data: file,
                              fields: { Name: f.Name },
                              map: mapping,
                              fixed,
                            });
                          }}
                        >
                          <label>
                            Template name
                            <input
                              key={edit ?? "new"}
                              defaultValue={
                                edit !== undefined ? d.templates[edit].name : ""
                              }
                              name="Name"
                              required
                            />
                          </label>
                          <div className="gridform">
                            {headers.map((x, i) => (
                              <div key={i}>
                                <label>
                                  {x}
                                  <select
                                    name={String(i)}
                                    value={mapping[i]}
                                    onChange={(e) =>
                                      remap(
                                        mapping.map((m, j) =>
                                          i === j ? e.target.value : m,
                                        ),
                                      )
                                    }
                                  >
                                    <option value="">Skip</option>
                                    <option value="fixed">Fixed Value</option>
                                    {columns.map((c) => (
                                      <option key={c}>{c}</option>
                                    ))}
                                  </select>
                                </label>
                                {mapping[i] === "fixed" && (
                                  <label>
                                    Fixed value for {x}
                                    <input
                                      maxLength={200}
                                      required
                                      value={fixed[i]}
                                      onChange={(e) =>
                                        setFixed(
                                          fixed.map((v, j) =>
                                            j === i ? e.target.value : v,
                                          ),
                                        )
                                      }
                                    />
                                  </label>
                                )}
                              </div>
                            ))}
                          </div>
                          {master && (
                            <p>
                              39-column carrier layout · Use inches. Confirm all
                              service and customs requirements before export.
                              Unmapped columns will be empty.
                            </p>
                          )}
                          {mappingIssues(headers, mapping, fixed, master).map(
                            (x) => (
                              <p role="alert" key={x}>
                                {x}
                              </p>
                            ),
                          )}
                          <Button
                            disabled={
                              busy ||
                              !!mappingIssues(headers, mapping, fixed, master)
                                .length
                            }
                          >
                            {edit ? "Update template" : "Save template"}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => {
                              inspect([]);
                              editTemplate(undefined);
                              upload("");
                            }}
                          >
                            Cancel
                          </Button>
                        </form>
                      )}
                    </>
                  )}
                </section>
              )}
              {page === "account" && (
                <section className="card pad">
                  <h2>{d.email}</h2>
                  <p>{d.role}</p>
                  {!!d.orgs.length && (
                    <label>
                      Organization
                      <select
                        value={d.id}
                        onChange={(e) =>
                          run("load", { org: e.target.value, shop: "" })
                        }
                      >
                        {d.orgs.map((x) => (
                          <option key={x}>{x}</option>
                        ))}
                      </select>
                    </label>
                  )}
                  {!demo && (
                    <form onSubmit={(e) => run("password", fields(e))}>
                      <label>
                        New password
                        <input
                          required
                          type="password"
                          minLength={15}
                          autoComplete="new-password"
                          name="password"
                        />
                      </label>
                      <p>
                        Use 15–128 characters with uppercase and lowercase
                        letters, a number and a symbol.
                      </p>
                      <Button>Update password</Button>
                    </form>
                  )}
                  <Button variant="outline" onClick={() => run("logout")}>
                    {demo ? "Reset demo" : "Sign out"}
                  </Button>
                  {manage && (
                    <details>
                      <summary>Audit log</summary>
                      {d.audit.map((x, i) => (
                        <p key={i}>{x}</p>
                      ))}
                    </details>
                  )}
                  {footer}
                </section>
              )}
            </>
          )}
        </article>
      </main>
    </div>
  );
}
const options: Record<string, string[]> = {
  "Weight unit": ["lb", "kg", "oz", "g"],
  "Dimension unit": ["in", "cm"],
  "PO boxes": ["No", "Yes"],
};
function Profiles({
  packageMode,
  d,
  manage,
  run,
}: {
  packageMode: boolean;
  d: Data;
  manage: boolean;
  run: Run;
}) {
  const list = packageMode ? d.packages : d.senders;
  const sample: Fields = {
    "Number of packages": "1",
    Weight: "10",
    "Weight unit": "lb",
    Length: "14",
    Width: "14",
    Height: "14",
    "Dimension unit": "in",
    Description: "Pops and Candies",
    "PO boxes": "No",
  };
  return (
    <section className="card pad">
      <p>
        Verify shipment details before exporting. Assign defaults under
        Connected stores.
      </p>
      {[...list, ...(manage ? [{} as Fields] : [])].map((item, i) => (
        <details key={i + list.length * 100} open={i === 0}>
          <summary>{item.Name || item.Company || "Add profile"}</summary>
          <form
            onSubmit={(e) =>
              run(packageMode ? "package" : "sender", {
                fields: fields(e),
                index: i,
              })
            }
          >
            {packageMode && manage && (
              <button
                type="button"
                className="link"
                onClick={(e) => {
                  const form = e.currentTarget.form!;
                  for (const [k, v] of Object.entries(sample))
                    (form.elements.namedItem(k) as HTMLInputElement).value = v;
                }}
              >
                Fill 1 package · 10 lb · 14 × 14 × 14 in · Pops and Candies
              </button>
            )}
            <fieldset className="gridform" disabled={!manage}>
              {(packageMode ? pack : sender).map((k) => (
                <label key={k}>
                  {k}
                  {options[k] ? (
                    <select name={k} defaultValue={item[k]}>
                      {options[k].map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      name={k}
                      defaultValue={
                        item[k] ?? (k === "Number of packages" ? "1" : "")
                      }
                      type={k === "Email" ? "email" : "text"}
                      required={k !== "Line 2"}
                    />
                  )}
                </label>
              ))}
            </fieldset>
            {manage && <Button>Save profile</Button>}
          </form>
        </details>
      ))}
    </section>
  );
}
