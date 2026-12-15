// Run from a trusted project source tree with Node 22+. Never print matches.
import { readFileSync, readdirSync, existsSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { parseEnv } from "node:util";
import { fileURLToPath } from "node:url";
const root = realpathSync(fileURLToPath(new URL("../", import.meta.url)));
process.chdir(root);
const strict = process.argv.includes("--release");
const git = (...args) =>
  execFileSync("git", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
let errors = 0;
function fail(reason) {
  ++errors;
  console.error("FAIL", reason);
}
const banned =
  /(?:^|\/)(?:\.env(?!\.example$)|\.dev\.vars|\.wrangler\/|\.next\/|\.open-next\/|node_modules\/|\.npm-cache\/|backup\/tools\/|certificates\/|test-results\/|playwright-report\/)|\.(?:xlsx?|xlsm|csv|ods|har|pem|key|crt|zip|gz|dpapi|sfpg(?:\.partial)?|dump|backup|pfx|p12|log|exe|sqlite\d?)$/i;
try {
  const projectRepo =
    realpathSync(git("rev-parse", "--show-toplevel").trim()) === root;
  if (!projectRepo) {
    if (strict) fail("Git top-level must equal the clean release directory");
    else
      console.warn(
        "WARNING parent Git root detected. Do not stage this working tree.",
      );
  }
  const tracked = git("ls-files", "-z", "--", ".").split("\0").filter(Boolean);
  if (tracked.some((name) => banned.test(name)))
    fail("A sensitive file type is tracked. Inspect Git locally.");
  if (strict && !tracked.length) fail("No staged or tracked release files");
} catch {
  if (strict) fail("Dedicated release repository unavailable");
}
const example = readFileSync(".env.example", "utf8");
if (
  example
    .split(/\r?\n/)
    .some((line) => line && !/^[A-Z][A-Z0-9_]*=$/.test(line))
)
  fail("Environment example contains more than empty names");
const env = { ...process.env };
for (const name of [
  ".env",
  ".env.production",
  ".env.local",
  ".env.production.local",
]) {
  if (existsSync(name))
    Object.assign(env, parseEnv(readFileSync(name, "utf8")));
}
const sensitive =
  /SUPABASE_(?:SECRET|SERVICE_ROLE)_KEY|SHOPIFY_CLIENT_SECRET|TOKEN_KEY|DATABASE_URL|BACKUP_PASSPHRASE|PGPASSWORD|PRIVATE_KEY|ACCESS_TOKEN|CF_API_TOKEN/;
const secrets = Object.entries(env)
  .filter(([key, value]) => sensitive.test(key) && value && value.length >= 8)
  .map(([, value]) => value);
if (
  Object.keys(env).some(
    (key) => key.startsWith("NEXT_PUBLIC_") && sensitive.test(key),
  )
)
  fail("Private key exposed through public environment name");
const credential =
  /(?:-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|(?:shp(?:at|ca|pa|ss)_|sb_secret_|gh[pousr]_|github_pat_)[\w-]{18,}|postgres(?:ql)?:\/\/[^:\s@]+:[^\s@/]+@|eyJ[\w-]{15,}\.[\w-]{16,}\.[\w-]{16,})/;
const excluded = new Set([
  ".git",
  ".next",
  ".npm-cache",
  "node_modules",
  ".wrangler",
  ".open-next",
  ".vercel",
  "backup/tools",
  "test-results",
  "playwright-report",
  "dist",
  "certificates",
]);
const counts = { source: 0, client: 0 };
function walk(dir, client = false) {
  for (const f of readdirSync(dir, { withFileTypes: true })) {
    const file = dir === "." ? f.name : dir + "/" + f.name;
    if (excluded.has(file)) continue;
    if (f.isSymbolicLink()) {
      if (strict) fail("Unexpected symlink in release");
      continue;
    }
    if (f.isDirectory()) {
      walk(file, client);
      continue;
    }
    if (
      banned.test(
        client
          ? file.replace(/^(?:\.next\/static|\.open-next\/assets|public)\//, "")
          : file,
      )
    ) {
      if (client) fail("Forbidden file type in public assets");
      continue;
    }
    if (
      !client &&
      !/\.(?:[cm]?[jt]sx?|css|html?|md|jsonc?|sql|cs|ya?ml|toml|sh|ps1|example|txt|svg)$/i.test(
        file,
      )
    )
      continue;
    const bytes = readFileSync(resolve(file));
    const text = bytes.toString("utf8");
    counts[client ? "client" : "source"]++;
    if (credential.test(text) || secrets.some((v) => bytes.includes(v)))
      fail(
        client
          ? "Possible credential in client assets"
          : "Possible credential in release source",
      );
    if (client && sensitive.test(text))
      fail("Server-only variable name in frontend");
  }
}
walk(".");
for (const dir of ["public", ".next/static", ".open-next/assets"])
  if (existsSync(dir)) walk(dir, true);
if (strict && !existsSync(".next/static")) fail("Build static assets missing");
console.log(
  "Checked",
  counts.source,
  "source files and",
  counts.client,
  "browser assets. Findings",
  errors,
);
if (errors) process.exitCode = 1;
