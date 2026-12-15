"use client";
import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useEffect } from "react";
import { ShieldCheck, KeyRound, UserPlus } from "lucide-react";
import type { EmployeeSummary } from "../lib/authz";
import { Button } from "./button";

type Result = {
  url?: string;
  message?: string;
  error?: string;
  invitation?: string;
};
export async function apiRequest(body: object) {
  return fetch("/api", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
    body: JSON.stringify(body),
  });
}
async function request(body: object) {
  const response = await apiRequest(body);
  const r: Result = await response.json().catch(() => ({}));
  if (!response.ok)
    throw Error(
      r.error || "Request failed. Check your connection and try again.",
    );
  if (r.url) location.assign(r.url);
  return r;
}
const fallback = (err: unknown) =>
  err instanceof Error ? err.message : "Unable to complete this request.";
function PasswordField() {
  return (
    <>
      <label>
        New password
        <input
          required
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={15}
          maxLength={128}
        />
      </label>
      <p>
        Use at least 15 characters with uppercase and lowercase letters, a
        number and a symbol. Avoid common passwords.
      </p>
    </>
  );
}
export function AuthPanel({ page }: { page: string }) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [grant, setGrant] = useState<{
      org?: string;
      invitation?: string;
      code?: string;
    }>({});
  const invite = page === "register",
    forgot = page === "forgot";
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      const url = new URL(location.href);
      if (invite && url.hash) {
        const params = new URLSearchParams(url.hash.slice(1));
        setGrant({
          org: params.get("org") ?? "",
          invitation: params.get("invitation") ?? "",
        });
        history.replaceState(history.state, "", url.pathname);
      } else if (forgot && url.searchParams.has("code")) {
        setGrant({ code: url.searchParams.get("code") ?? "" });
        history.replaceState(history.state, "", url.pathname);
      } else if (forgot && (url.hash || url.searchParams.has("error"))) {
        setError("This link is invalid or expired. Request a new one.");
        history.replaceState(history.state, "", url.pathname);
      }
    });
    return () => {
      active = false;
    };
  }, [invite, forgot]);
  const action = invite
    ? "activate"
    : forgot
      ? grant.code
        ? "recover"
        : "forgot"
      : "login";
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage("");
    setError("");
    const fields = new FormData(e.currentTarget);
    try {
      const result = await request({
        action,
        ...grant,
        email: fields.has("email")
          ? String(fields.get("email")).trim()
          : undefined,
        password: fields.get("password") ?? undefined,
        remember: action === "login" && fields.has("remember"),
      });
      if (result.message) setMessage(result.message);
    } catch (err) {
      setError(fallback(err));
    } finally {
      setBusy(false);
    }
  }
  if (invite && (!grant.invitation || !grant.org))
    return (
      <>
        <p>Open your private invitation link to create a password.</p>
        <Link href="/login">Back to sign in</Link>
      </>
    );
  return (
    <form method="post" action="/api" onSubmit={submit} aria-busy={busy}>
      {(action === "login" || action === "forgot") && (
        <label>
          Work email
          <input type="email" name="email" autoComplete="username" required />
        </label>
      )}
      {action === "login" && (
        <>
          <label>
            Password
            <input
              type="password"
              name="password"
              autoComplete="current-password"
              maxLength={128}
              required
            />
          </label>
          <label className="remember-choice">
            <input type="checkbox" name="remember" /> Remember me for up to 30
            days
          </label>
        </>
      )}
      {(action === "activate" || action === "recover") && <PasswordField />}
      {action === "forgot" && (
        <p>Open the reset link in this browser on this device.</p>
      )}
      {error && (
        <p role="alert" className="notice">
          {error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      <Button disabled={busy}>
        {busy
          ? "Please wait…"
          : action === "login"
            ? "Sign in"
            : action === "activate"
              ? "Create password"
              : action === "forgot"
                ? "Send reset link"
                : "Reset password"}
      </Button>
      {action === "login" ? (
        <Link href="/forgot" prefetch={false}>
          Forgot password?
        </Link>
      ) : (
        <Link href="/login" prefetch={false}>
          Back to sign in
        </Link>
      )}
    </form>
  );
}
export function SecurityPanel() {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await request({
        action: "password",
        ...Object.fromEntries(new FormData(e.currentTarget)),
      });
    } catch (err) {
      setError(fallback(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card pad">
      <h2 className="flex items-center gap-2">
        <ShieldCheck size={20} />
        Sign-in protection
      </h2>
      <p>
        Use Remember me only on a trusted device. Sessions expire after 30 days.
        Report suspected account misuse to your workspace owner.
      </p>
      <h3 className="flex items-center gap-2">
        <KeyRound size={17} />
        Change your password
      </h3>
      <form method="post" action="/api" onSubmit={submit}>
        <PasswordField />
        <p>Changing your password signs you out on all devices.</p>
        {error && <p role="alert">{error}</p>}
        <Button disabled={busy}>Change password and sign out</Button>
      </form>
    </section>
  );
}

type Directory = {
  id: string;
  version: number;
  role: string;
  stores: string[];
  staff?: EmployeeSummary[];
};
function localDate(s: string) {
  return s
    ? new Date(s).toLocaleString("en-CA", {
        timeZone: "America/Vancouver",
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "Unavailable";
}
function StaffForm({ d, record }: { d: Directory; record?: EmployeeSummary }) {
  const [invitation, setInvitation] = useState(""),
    [copied, setCopied] = useState(false);
  const [role, setRole] = useState(
    record?.role === "Administrator" ? "Administrator" : "Shipping employee",
  );
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function handle(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fields = new FormData(e.currentTarget),
      operation = (e.nativeEvent as SubmitEvent).submitter?.getAttribute(
        "value",
      );
    if (!operation || busy) return;
    const email = String(fields.get("email")).trim().toLowerCase();
    if (
      !confirm(
        operation +
          " access for " +
          email +
          "?" +
          (role === "Administrator" &&
          !["Revoke", "Deactivate"].includes(operation)
            ? " Administrators can access every connected store."
            : ""),
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      const result = await request({
        action: "member",
        org: d.id,
        version: d.version,
        email,
        assigned: fields.getAll("stores"),
        fields: { Name: fields.get("name"), Role: role, Operation: operation },
      });
      if (result.invitation) {
        setInvitation(result.invitation);
        setBusy(false);
        return;
      }
      location.reload();
    } catch (err) {
      setError(fallback(err));
      setBusy(false);
    }
  }
  if (invitation)
    return (
      <section className="grid gap-3" aria-label="Private invitation">
        <p role="status">
          Share only with the intended employee. This link works once and
          expires within one hour.
        </p>
        <label>
          Invitation link
          <input
            readOnly
            value={invitation}
            onFocus={(e) => e.currentTarget.select()}
          />
        </label>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(invitation);
                setCopied(true);
              } catch {
                setError("Select the invitation link and copy it manually.");
              }
            }}
          >
            {copied ? "Copied" : "Copy invitation link"}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => location.reload()}
          >
            Done
          </Button>
        </div>
        {error && <p role="alert">{error}</p>}
      </section>
    );
  return (
    <form method="post" action="/api" onSubmit={handle} aria-busy={busy}>
      <div className="gridform">
        <label>
          Employee name
          <input
            required
            maxLength={100}
            name="name"
            defaultValue={record?.name}
          />
        </label>
        <label>
          Work email
          <input
            required
            name="email"
            type="email"
            readOnly={!!record}
            defaultValue={record?.email}
          />
        </label>
        <label>
          Permission level
          <select value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="Shipping employee">Employee</option>
            {d.role === "Owner" && <option>Administrator</option>}
          </select>
        </label>
      </div>
      {role === "Administrator" ? (
        <p>
          Administrators can access every connected store, review addresses,
          approve repeat exports, manage store connections, shipping settings
          and employee access.
        </p>
      ) : (
        <fieldset>
          <legend>Assigned stores</legend>
          {d.stores.length ? (
            d.stores.map((shop) => (
              <label
                key={shop}
                style={{ flexDirection: "row", alignItems: "center" }}
              >
                <input
                  style={{ width: "auto" }}
                  type="checkbox"
                  name="stores"
                  value={shop}
                  defaultChecked={record?.stores.includes(shop)}
                />
                {shop}
              </label>
            ))
          ) : (
            <p>Connect a store before assigning shipping access.</p>
          )}
        </fieldset>
      )}
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {!record && (
          <Button disabled={busy} value="Invite">
            Generate invitation link
          </Button>
        )}
        {(record?.status === "Pending" || record?.status === "Revoked") && (
          <Button disabled={busy} value="Resend">
            Regenerate invitation
          </Button>
        )}
        {(!record || record.status === "Unassigned") && (
          <Button variant="outline" disabled={busy} value="Assign">
            Authorize verified account
          </Button>
        )}
        {record?.status === "Active" && (
          <>
            <Button disabled={busy} value="Update">
              Save changes
            </Button>
            <Button
              disabled={busy}
              value="Revoke"
              formNoValidate
              variant="outline"
            >
              Revoke sessions
            </Button>
          </>
        )}
        {record?.status === "Pending" && (
          <Button
            disabled={busy}
            value="Cancel"
            formNoValidate
            variant="outline"
          >
            Revoke invitation
          </Button>
        )}
        {record?.status === "Inactive" && (
          <Button disabled={busy} value="Reactivate">
            Reactivate
          </Button>
        )}
        {record && record.status === "Active" && (
          <Button
            disabled={busy}
            value="Deactivate"
            formNoValidate
            variant="outline"
          >
            Deactivate
          </Button>
        )}
      </div>
    </form>
  );
}
export function StaffManager({ d }: { d: Directory }) {
  if (!["Owner", "Administrator"].includes(d.role))
    return <p role="alert">Access restricted.</p>;
  return (
    <section className="card pad">
      <h2 className="flex items-center gap-2">
        <UserPlus size={20} />
        Invite an employee
      </h2>
      <p>
        Generate a private link, copy it and send it directly to the employee.
        An existing verified account can be assigned instead.
      </p>
      <StaffForm d={d} />
      <h2 className="mt-6">Workspace access</h2>
      <p>
        Times use Vancouver time. Permission changes require a fresh sign-in.
      </p>
      {d.staff
        ?.filter(
          (record) => d.role === "Owner" || record.role === "Shipping employee",
        )
        .map((record) => (
          <details key={record.email}>
            <summary>
              {record.name || record.email} ·{" "}
              {record.role === "Shipping employee" ? "Employee" : record.role} ·{" "}
              {record.status}
              {record.acceptedAt &&
                " · Invitation accepted " + localDate(record.acceptedAt)}
              {record.status === "Pending" && record.expiresAt
                ? " · Expires " +
                  localDate(new Date(record.expiresAt).toISOString())
                : ""}
            </summary>
            <p>
              {record.email} · Created {localDate(record.created)} · Last
              sign-in {localDate(record.lastLogin)}
            </p>
            {record.role !== "Owner" && <StaffForm d={d} record={record} />}
          </details>
        ))}
    </section>
  );
}
