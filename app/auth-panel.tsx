"use client";
import { useState, type FormEvent } from "react";
import Link from "next/link";
import Image from "next/image";
import { ShieldCheck, KeyRound, UserPlus } from "lucide-react";
import type { EmployeeSummary } from "../lib/authz";
import { Button } from "./button";

type Result = {
  url?: string;
  message?: string;
  error?: string;
  mfa?: boolean;
  qr?: string;
  recovery?: boolean;
};
function askForCode() {
  return new Promise<string>((resolve, reject) => {
    const dialog = document.createElement("dialog"),
      form = document.createElement("form"),
      heading = document.createElement("h2"),
      label = document.createElement("label"),
      input = document.createElement("input"),
      submit = document.createElement("button"),
      cancel = document.createElement("button");
    dialog.setAttribute("aria-label", "Verify sensitive action");
    heading.textContent = "Confirm your identity";
    label.textContent = "Current authenticator code";
    input.autocomplete = "one-time-code";
    input.required = true;
    input.inputMode = "numeric";
    input.pattern = "[0-9]{6}";
    input.maxLength = 6;
    input.autofocus = true;
    label.append(input);
    submit.textContent = "Verify and continue";
    submit.className = "btn bg-blue-600 text-white rounded-lg font-semibold";
    cancel.type = "button";
    cancel.textContent = "Cancel";
    cancel.className = "link";
    cancel.onclick = () => dialog.close();
    form.onsubmit = (e) => {
      e.preventDefault();
      dialog.close("verify");
    };
    dialog.onclose = () => {
      const value = input.value;
      input.value = "";
      dialog.remove();
      if (dialog.returnValue === "verify") resolve(value);
      else reject(Error("Verification cancelled. No changes made."));
    };
    form.append(heading, label, submit, cancel);
    dialog.append(form);
    document.body.append(dialog);
    dialog.showModal();
  });
}
export async function apiRequest(body: object) {
  const send = (payload: object) =>
    fetch("/api", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      body: JSON.stringify(payload),
    });
  const response = await send(body);
  // Only retry an explicit precondition failure, never an uncertain write.
  if (
    response.status === 428 &&
    (await response.clone().json()).requireMfa === true
  )
    return send({ ...body, stepCode: await askForCode() });
  return response;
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
    [pending, setPending] = useState<Result>(),
    [sent, setSent] = useState(false);
  const invite = page === "register",
    forgot = page === "forgot";
  const action = pending
    ? "mfa"
    : invite
      ? "activate"
      : forgot
        ? sent
          ? "recover"
          : "forgot"
        : "login";
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const fields = new FormData(e.currentTarget);
      const r = await request({
        action,
        ...Object.fromEntries(fields),
        remember: action === "login" && fields.has("remember"),
      });
      if (r.mfa) setPending(r);
      else if (action === "forgot") setSent(true);
    } catch (err) {
      setError(fallback(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form key={action} onSubmit={submit} aria-busy={busy}>
      {pending ? (
        <>
          <h3 className="flex items-center gap-2">
            <ShieldCheck size={18} />
            Authenticator verification
          </h3>
          {pending.qr ? (
            <>
              <p>
                Scan this private code with your authenticator app. Keep the
                image confidential.
              </p>
              <Image
                unoptimized
                src={pending.qr}
                width={210}
                height={210}
                alt="Scan once to enroll your authenticator"
                className="mx-auto"
              />
            </>
          ) : (
            <p>Enter the current code from your authenticator app.</p>
          )}
          <label>
            Authenticator code
            <input
              required
              name="code"
              autoComplete="one-time-code"
              inputMode="numeric"
              pattern="[0-9]{6}"
              maxLength={6}
            />
          </label>
          {pending.recovery && <PasswordField />}
          <p>This sign-in expires in five minutes.</p>
        </>
      ) : (
        <>
          {invite && (
            <p>
              Only invited staff can activate an account. Enter the code sent to
              your approved work email.
            </p>
          )}
          {sent && (
            <p role="status">
              If your account is eligible, a recovery code will arrive by email.
              Enter the same work email and the code.
            </p>
          )}
          <label>
            Work email
            <input required name="email" type="email" autoComplete="username" />
          </label>
          {(invite || sent) && (
            <label>
              Email code
              <input
                required
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6,10}"
                maxLength={10}
              />
            </label>
          )}
          {invite ? (
            <PasswordField />
          ) : (
            !forgot && (
              <label>
                Password
                <input
                  required
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  minLength={15}
                  maxLength={128}
                />
              </label>
            )
          )}
          {action === "login" && (
            <label className="remember-choice">
              <input type="checkbox" name="remember" /> Remember me on this
              device for up to 30 days
            </label>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
      <Button disabled={busy}>
        {busy
          ? "Verifying…"
          : pending
            ? pending.recovery
              ? "Reset password"
              : "Verify and sign in"
            : invite
              ? "Activate invitation"
              : forgot
                ? sent
                  ? "Verify email"
                  : "Send recovery code"
                : "Sign in"}
      </Button>
      {pending ? (
        <Button
          variant="outline"
          type="button"
          onClick={() => {
            setPending(undefined);
            setError("");
            setSent(false);
          }}
        >
          Start over
        </Button>
      ) : page === "login" ? (
        <>
          <Link href="/forgot" prefetch={false}>
            Forgot password?
          </Link>
          <Link href="/register" prefetch={false}>
            Activate an invitation
          </Link>
        </>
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
        Authenticator verification is required. Sessions last up to 30 days.
        Choose Remember me only on a trusted device. Sensitive changes require a
        code verified within the last five minutes. If you lose your
        authenticator or suspect account misuse, report it to the workspace
        owner immediately.
      </p>
      <h3 className="flex items-center gap-2">
        <KeyRound size={17} />
        Change your password
      </h3>
      <form onSubmit={submit}>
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
      await request({
        action: "member",
        org: d.id,
        version: d.version,
        email,
        assigned: fields.getAll("stores"),
        fields: { Name: fields.get("name"), Role: role, Operation: operation },
      });
      location.reload();
    } catch (err) {
      setError(fallback(err));
      setBusy(false);
    }
  }
  return (
    <form onSubmit={handle} aria-busy={busy}>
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
            Send invitation
          </Button>
        )}
        {record?.status === "Pending" && (
          <Button disabled={busy} value="Resend">
            Resend invitation
          </Button>
        )}
        {(!record ||
          record.status === "Unassigned" ||
          record.status === "Pending") && (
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
        {record?.status === "Inactive" && (
          <Button disabled={busy} value="Reactivate">
            Reactivate
          </Button>
        )}
        {record &&
          (record.status === "Active" || record.status === "Pending") && (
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
        Send an invitation to a new staff member or authorize an existing
        verified account. Confirm their identity and Cloudflare Access allowlist
        entry first.
      </p>
      <StaffForm d={d} />
      <h2 className="mt-6">Workspace access</h2>
      <p>
        Times use Vancouver time. Last sign-in records the Supabase primary
        sign-in and does not establish successful MFA. Permission changes
        require a fresh sign-in.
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
