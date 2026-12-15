// Copy reviewed source types into a NEW directory. Never copy credentials, fixtures,
// browser artifacts, Lab output, .git history or the Windows backup runtime.
import {
  existsSync,
  lstatSync,
  realpathSync,
  readdirSync,
  mkdirSync,
  copyFileSync,
  constants,
} from "node:fs";
import { dirname, resolve, relative, join, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
const root = realpathSync(fileURLToPath(new URL("../", import.meta.url)));
process.chdir(root);
const requested = process.argv[2];
if (!requested || !isAbsolute(requested) || existsSync(requested))
  throw Error("Supply a new absolute directory outside all Git roots");
const parent = realpathSync(dirname(requested));
if (
  !relative(root, parent).startsWith("..") &&
  !isAbsolute(relative(root, parent))
)
  throw Error("Use a separate parent directory");
for (let d = parent; ; d = dirname(d)) {
  if (existsSync(join(d, ".git")))
    throw Error("Destination has a parent Git repository");
  if (d === dirname(d)) break;
}
execFileSync(process.execPath, ["scripts/security-scan.mjs"], {
  stdio: "inherit",
});
const sources = [
  ".gitignore",
  ".env.example",
  "package.json",
  "package-lock.json",
  "next.config.ts",
  "open-next.config.ts",
  "postcss.config.mjs",
  "tsconfig.json",
  "eslint.config.mjs",
  "playwright.config.ts",
  "proxy.ts",
  "wrangler.jsonc",
];
const docs = readdirSync(root).filter((s) => /^[A-Z0-9-]+\.md$/.test(s));
for (const d of [
  "app",
  "lib",
  "tests",
  "scripts",
  "supabase",
  "deploy",
  "backup",
]) {
  for (const f of readdirSync(d, { recursive: true, withFileTypes: true })) {
    const p = relative(root, join(f.parentPath, f.name)).replaceAll("\\", "/");
    if (p.startsWith("backup/tools/")) continue;
    if (f.isSymbolicLink())
      throw Error("Review source symlink before releasing");
    if (
      !f.isFile() ||
      !(d === "backup"
        ? /^backup\/(ShipFlow\.cs|vault\.mjs)$/.test(p)
        : /\.(?:ts|tsx|mjs|css|svg|sql|example)$/.test(p))
    )
      continue;
    sources.push(p);
  }
}
mkdirSync(requested, { mode: 0o700 });
for (const p of [...sources, ...docs]) {
  if (!lstatSync(p).isFile()) throw Error("Review release inventory");
  const target = resolve(requested, p);
  mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
  copyFileSync(p, target, constants.COPYFILE_EXCL);
}
console.log(
  "Candidate copied. Inspect every file before creating a private repository. No Git or network action taken.",
);
