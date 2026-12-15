import { defineConfig } from "@playwright/test";
export default defineConfig({
  testMatch: "**/*browser.spec.ts",
  workers: 1,
  globalSetup: "./tests/fixtures-setup.ts",
  use: { baseURL: "http://127.0.0.1:3100", channel: "msedge", headless: true },
});
