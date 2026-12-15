import {
  randomBytes,
  createCipheriv,
  createDecipheriv,
  scryptSync,
  randomUUID,
} from "node:crypto";
import { spawnSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const here = path.dirname(fileURLToPath(import.meta.url));
const bin = path.resolve(here, "tools/pgsql/bin");
const base = {
  SystemRoot: process.env.SystemRoot,
  PATH: bin + ";" + process.env.SystemRoot + "\\System32",
  TEMP: tmpdir(),
  TMP: tmpdir(),
  PGCONNECT_TIMEOUT: "15",
  PGCLIENTENCODING: "UTF8",
};
let stage = "startup";
function diagnostic(r) {
  const s = r.stderr?.toString() ?? "";
  const cases = [
    [
      /certificate verify failed|unable to get local issuer|self-signed/i,
      "TLS certificate chain verification failed",
    ],
    [/does not match host/i, "TLS hostname mismatch"],
    [
      /root certificate|SSL_CTX|default verify paths/i,
      "TLS trust store unavailable",
    ],
    [/password authentication failed/i, "password authentication failed"],
    [
      /wrong password|SASL authentication failed/i,
      "database authentication rejected",
    ],
    [/tenant or user not found/i, "pooler project or username mismatch"],
    [/server version mismatch/i, "incompatible pg_dump version"],
    [/could not translate host/i, "DNS lookup failed"],
    [/timeout expired/i, "connection timeout"],
    [/permission denied/i, "permission denied"],
    [/unsupported startup|startup parameter/i, "unsupported connection option"],
    [/SSL error/i, "TLS error"],
    [/FATAL:/i, "server rejected connection"],
  ];
  return (
    cases.find(([pattern]) => pattern.test(s))?.[1] ??
    (["ENOENT", "ETIMEDOUT", "ENOBUFS", "EACCES"].includes(r.error?.code)
      ? r.error.code
      : "unclassified PostgreSQL failure")
  );
}
function pg(program, args, env = {}, input, ignore = false) {
  stage = program;
  const r = spawnSync(path.join(bin, program + ".exe"), args, {
    env: { ...base, ...env },
    input,
    windowsHide: true,
    stdio: ignore ? "ignore" : "pipe",
    timeout: 600000,
    maxBuffer: 768 * 1024 * 1024,
  });
  if (r.status !== 0) {
    console.error(diagnostic(r) + " (exit " + r.status + ")");
    throw Error();
  }
  return r.stdout;
}
function sql(env, statement) {
  return pg(
    "psql",
    ["-XqAt", "--no-password", "-v", "ON_ERROR_STOP=1", "-f", "-"],
    env,
    statement + "\n",
  )
    .toString()
    .trim();
}
const magic = Buffer.from("SFPG01");
function crypt(pass, salt, iv, dec) {
  const key = scryptSync(pass, salt, 32, {
    N: 131072,
    r: 8,
    p: 1,
    maxmem: 256 * 1024 * 1024,
  });
  const cipher = (dec ? createDecipheriv : createCipheriv)(
    "aes-256-gcm",
    key,
    iv,
  );
  cipher.setAAD(magic);
  key.fill(0);
  return cipher;
}
function encrypt(data, pass) {
  const salt = randomBytes(16),
    iv = randomBytes(12),
    cipher = crypt(pass, salt, iv, false);
  return Buffer.concat([
    magic,
    salt,
    iv,
    cipher.update(data),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
}
function decrypt(file, pass) {
  stage = "authentication";
  assert(file.subarray(0, 6).equals(magic));
  const cipher = crypt(pass, file.subarray(6, 22), file.subarray(22, 34), true);
  cipher.setAuthTag(file.subarray(-16));
  return Buffer.concat([cipher.update(file.subarray(34, -16)), cipher.final()]);
}
function dump(env) {
  const data = pg(
    "pg_dump",
    [
      "--no-password",
      "--format=custom",
      "--schema=public",
      "--schema=auth",
      "--schema=shipflow_private",
      "--lock-wait-timeout=30s",
    ],
    { ...env, PGOPTIONS: "-c default_transaction_read_only=on" },
  );
  return data;
}
function validate(data) {
  const list = pg("pg_restore", ["--list"], {}, data).toString();
  stage = "archive coverage";
  for (const t of [
    "auth users",
    "auth identities",
    ...[
      "organizations",
      "memberships",
      "connected_stores",
      "export_batches",
      "exported_orders",
      "privacy_requests",
      "audit_logs",
      "limits",
    ].map((t) => "public " + t),
  ])
    assert(list.includes(" TABLE DATA " + t + " "));
  assert(list.includes(" SCHEMA - shipflow_private "));
  assert(list.includes(" POLICY public memberships "));
}
function drill(data, synthetic = false, root = tmpdir(), recoverPassword) {
  // No restore target can be provided by the caller.
  const scratch = fs.mkdtempSync(path.join(root, "sf-drill-")),
    dir = path.join(scratch, "db"),
    pwfile = path.join(scratch, "once");
  const env = {
    PGHOST: "127.0.0.1",
    PGPORT: String(50000 + (randomBytes(2).readUInt16LE() % 14000)),
    PGUSER: "postgres",
    PGPASSWORD: randomBytes(36).toString("hex"),
    PGDATABASE: "postgres",
    PGSSLMODE: "disable",
  };
  let started = false,
    keep = false;
  try {
    fs.writeFileSync(pwfile, env.PGPASSWORD + "\n", { flag: "wx" });
    pg("initdb", [
      "-D",
      dir,
      "--no-locale",
      "--encoding=UTF8",
      "--auth=scram-sha-256",
      "-U",
      "postgres",
      "--pwfile=" + pwfile,
    ]);
    fs.unlinkSync(pwfile);
    pg(
      "pg_ctl",
      [
        "start",
        "-l",
        path.join(scratch, "local.log"),
        "-D",
        dir,
        "-w",
        "-o",
        "-h 127.0.0.1 -p " +
          env.PGPORT +
          " -c log_statement=none -c log_min_messages=panic -c log_min_error_statement=panic",
      ],
      {},
      undefined,
      true,
    );
    started = true;
    assert.equal(
      path.resolve(sql(env, "show data_directory;")).toLowerCase(),
      path.resolve(dir).toLowerCase(),
    );
    sql(
      env,
      "create role anon;create role authenticated;create role service_role bypassrls;create role supabase_auth_admin;create role supabase_admin;create role authenticator;create role dashboard_user;create role supabase_functions_admin;create schema extensions;",
    );
    if (synthetic) {
      sql(
        env,
        "create schema auth;create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,deleted_at timestamptz,encrypted_password text);create table auth.identities(id uuid primary key);create function auth.uid() returns uuid language sql as $$select null::uuid$$;",
      );
      sql(
        env,
        fs.readFileSync(
          path.resolve(here, "../supabase/migrations/001_shipflow.sql"),
          "utf8",
        ),
      );
      const id = randomUUID();
      sql(
        env,
        "insert into auth.users values ('" +
          id +
          "','qa@example.invalid',now(),null,'fixture');insert into auth.identities values ('" +
          id +
          "');insert into public.organizations(id,state) values ('" +
          id +
          "','" +
          JSON.stringify({
            members: { "qa@example.invalid": "Owner" },
            identities: { "qa@example.invalid": id },
            stores: {},
            audit: [],
            history: [],
            packages: [],
            senders: [],
            templates: [],
          }) +
          "');",
      );
      const pass = randomBytes(32).toString("hex"),
        plain = dump(env),
        backup = encrypt(plain, pass);
      assert(!backup.includes(Buffer.from("qa@example.invalid")));
      const corrupt = Buffer.from(backup);
      corrupt[40] ^= 1;
      assert.throws(() => decrypt(corrupt, pass));
      assert.throws(() => decrypt(backup, pass + "bad"));
      data = decrypt(backup, pass);
      assert(data.equals(plain));
      validate(data);
      sql(env, "create database recovered template template0;");
      env.PGDATABASE = "recovered";
    }
    // Fresh local cluster only. Template0 already includes the empty public schema.
    if (
      pg("pg_restore", ["--list"], {}, data)
        .toString()
        .includes(" SCHEMA - public ")
    )
      sql(env, "drop schema public;");
    pg(
      "pg_restore",
      [
        "--no-owner",
        "--exit-on-error",
        "--single-transaction",
        "--dbname=" + env.PGDATABASE,
      ],
      env,
      data,
    );
    assert.equal(
      sql(
        env,
        "select count(*) from pg_class where relnamespace='public'::regnamespace and relrowsecurity and relname in ('organizations','memberships','connected_stores','export_batches','exported_orders','privacy_requests','audit_logs','limits');",
      ),
      "8",
    );
    assert.equal(
      sql(
        env,
        "select count(*) from public.organizations o left join auth.users u on o.id=u.id where u.id is null;",
      ),
      "0",
    );
    if (synthetic)
      assert.equal(
        sql(
          env,
          "select count(*) from auth.users join public.memberships on user_id=id where encrypted_password='fixture';",
        ),
        "1",
      );
    if (recoverPassword) {
      assert(/^[a-zA-Z0-9_-]{32,100}$/.test(recoverPassword));
      sql(env, "alter role postgres password '" + recoverPassword + "';");
      keep = true;
    }
    console.log("PASS isolated PostgreSQL restore, Auth relationships and RLS");
  } finally {
    const last = stage;
    if (started || fs.existsSync(path.join(dir, "postmaster.pid")))
      pg("pg_ctl", ["stop", "-D", dir, "-m", "fast", "-w"]);
    stage = "drill cleanup";
    if (keep) console.log("Stopped isolated recovery cluster in " + dir);
    if (
      !keep &&
      path.dirname(scratch) === path.resolve(root) &&
      path.basename(scratch).startsWith("sf-drill-")
    )
      fs.rmSync(scratch, { recursive: true, maxRetries: 5, retryDelay: 400 });
    stage = last;
  }
}
const pattern = /^shipflow-(\d{13})\.sfpg$/;
function expired(names, now) {
  return names.filter((name) => {
    const x = pattern.exec(name);
    return x && Number(x[1]) <= now - 7 * 86400000;
  });
}
function remoteDump(env) {
  if (
    env.PGSSLROOTCERT === "system" &&
    env.PGHOST.endsWith(".pooler.supabase.com")
  ) {
    stage = "Supabase CA verification";
    const file = path.join(here, "prod-ca-2021.crt");
    const pem = fs.readFileSync(file, "ascii");
    assert(
      /^-----BEGIN CERTIFICATE-----[A-Za-z0-9+/=\r\n]+-----END CERTIFICATE-----\s*$/.test(
        pem,
      ),
    );
    assert.equal(
      new X509Certificate(pem).fingerprint256,
      "80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA",
    );
    env.PGSSLROOTCERT = file;
    console.log("Using pinned Supabase Root 2021 CA");
  }
  const version = sql(env, "SHOW server_version_num;");
  assert(/^\d{5,6}$/.test(version));
  const client = pg("pg_dump", ["--version"])
    .toString()
    .match(/PostgreSQL\) (\d+\.\d+)/);
  console.log(
    "PASS authenticated with verify-full. Server version number",
    version,
    "pg_dump",
    client[1],
  );
  stage = "pg_dump compatibility";
  assert(Number(version) < (parseInt(client[1], 10) + 1) * 10000);
  return dump(env);
}
function main() {
  const action = process.argv[2];
  if (action === "Test") {
    const now = Date.now(),
      old = "shipflow-" + (now - 8 * 86400000) + ".sfpg";
    assert.deepEqual(
      expired(
        [
          old,
          "shipflow-" + now + ".sfpg",
          "other.sfpg",
          "shipflow-" + (now - 7 * 86400000) + ".sfpg",
        ],
        now,
      ),
      [old, "shipflow-" + (now - 7 * 86400000) + ".sfpg"],
    );
    drill(null, true);
    return;
  }
  const { root, host, user, password, pass, ca, file, recoverPassword } =
    JSON.parse(fs.readFileSync(0, "utf8").replace(/^\uFEFF/, ""));
  assert(pass.length >= 24);
  if (action === "RestoreTest" || action === "RecoverLocal") {
    assert(pattern.test(file));
    const data = decrypt(fs.readFileSync(path.join(root, file)), pass);
    validate(data);
    if (action === "RecoverLocal") assert(recoverPassword);
    drill(
      data,
      false,
      root,
      action === "RecoverLocal" ? recoverPassword : undefined,
    );
    return;
  }
  assert.equal(action, "Backup");
  assert(
    /^db\.[a-z0-9]+\.supabase\.co$|^aws-[a-z0-9-]+\.pooler\.supabase\.com$/.test(
      host,
    ),
  );
  assert(/^postgres(\.[a-z0-9]+)?$/.test(user));
  if (host.endsWith(".pooler.supabase.com")) {
    stage = "pooler username";
    assert(/^postgres\.[a-z0-9]{20}$/.test(user));
  }
  console.log(
    host.endsWith(".pooler.supabase.com")
      ? "Session pooler 5432"
      : "Direct 5432",
  );
  const env = {
    PGHOST: host,
    PGUSER: user,
    PGDATABASE: "postgres",
    PGPORT: "5432",
    PGPASSWORD: password,
    PGSSLMODE: "verify-full",
    PGSSLROOTCERT: ca,
  };
  const plain = remoteDump(env);
  validate(plain);
  const now = Date.now(),
    dest = path.join(root, "shipflow-" + now + ".sfpg");
  stage = "encrypted write";
  fs.writeFileSync(dest + ".partial", encrypt(plain, pass), {
    flag: "wx",
    flush: true,
  });
  const check = decrypt(fs.readFileSync(dest + ".partial"), pass);
  assert(check.equals(plain));
  validate(check);
  fs.renameSync(dest + ".partial", dest);
  console.log("PASS encrypted archive and schema coverage");
  stage = "seven-day rotation";
  for (const name of expired(fs.readdirSync(root), now)) {
    const target = path.join(root, name);
    if (fs.lstatSync(target).isFile()) fs.unlinkSync(target);
  }
  console.log("PASS rotation");
}
try {
  main();
} catch {
  console.error("FAIL at " + stage);
  process.exitCode = 1;
}
