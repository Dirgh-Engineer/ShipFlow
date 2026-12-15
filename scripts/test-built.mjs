// Run the built UI on loopback. The test adapter only forwards UI GETs.
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
const port = "3197";
const origin = "http://127.0.0.1:" + port;
const env = {
  PATH: process.env.PATH,
  SystemRoot: process.env.SystemRoot,
  TMP: process.env.TMP,
  TEMP: process.env.TEMP,
  APP_URL: origin,
  SHIPFLOW_DEMO: "false",
  SHIPFLOW_RETENTION_ENABLED: "false",
  SUPABASE_URL: "https://supabase.invalid",
  SUPABASE_SECRET_KEY: "",
  SUPABASE_SERVICE_ROLE_KEY: "",
  SUPABASE_PUBLISHABLE_KEY: "",
  SHOPIFY_CLIENT_ID: "",
  SHOPIFY_CLIENT_SECRET: "",
  TOKEN_KEY: randomBytes(32).toString("base64"),
  NEXT_TELEMETRY_DISABLED: "1",
};
const server = spawn(
  process.execPath,
  ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", port],
  { env, stdio: "inherit" },
);
try {
  for (let i = 0; ; ++i) {
    await delay(250);
    if (server.exitCode !== null || i > 60)
      throw Error("Local test server unavailable");
    const response = await fetch(origin + "/login").catch(() => undefined);
    if (response?.ok) break;
  }
  const suite = spawn(
    process.execPath,
    ["node_modules/@playwright/test/cli.js", "test", "--reporter=line"],
    {
      env: {
        ...process.env,
        SHIPFLOW_UI_PORT: port,
        SHIPFLOW_TEST_KEY: env.TOKEN_KEY,
      },
      stdio: "inherit",
    },
  );
  const [code] = await once(suite, "exit");
  process.exitCode = code ?? 1;
} finally {
  if (server.exitCode === null) server.kill();
}
