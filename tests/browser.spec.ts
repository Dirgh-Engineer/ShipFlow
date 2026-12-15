import { test, expect } from "@playwright/test";
import Excel from "exceljs";
test("Owner retains store and administration during Shopify outage", async ({
  page,
}) => {
  let offline = true;
  await page.route("**/api", (route) => {
    const body = route.request().postDataJSON();
    if (offline && body.action === "load" && body.settings === false)
      return route.fulfill({
        status: 400,
        json: { error: "Shopify access is disabled for this store." },
      });
    return route.continue();
  });
  await page.goto("/dashboard");
  await expect(page.getByText(/Orders are unavailable/)).toBeVisible();
  await expect(page.locator('a[href="/security"]').first()).toBeVisible();
  await expect(
    page.locator('option[value="fixture.myshopify.com"]'),
  ).toHaveCount(1);
  await expect(page.locator("tbody tr")).toHaveCount(0);
  offline = false;
  await page.getByRole("button", { name: "Refresh orders" }).click();
  await expect(page.locator("tbody tr")).toHaveCount(10);
});
test("dashboard selection, filters and workbook", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page.getByText("DEMO MODE")).toHaveCount(0);
  const first = page.getByRole("checkbox", { name: "#1100" });
  await first.check();
  await expect(page.getByText("Export Excel (1)")).toBeVisible();
  await page.getByText("Clear selection").click();
  await page.getByPlaceholder("Search order number").fill("1096");
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await expect(page.getByRole("checkbox", { name: "#1096" })).toBeDisabled();
  await page.getByPlaceholder("Search order number").clear();
  await page.getByText("Select all eligible").click();
  await page.getByText("Export Excel (95)").click();
  const downloaded = page.waitForEvent("download");
  await page.getByText("Download Excel").click();
  const wb = new Excel.Workbook();
  await wb.xlsx.readFile(await (await downloaded).path());
  expect(wb.worksheets[0].rowCount).toBe(96);
  await expect(first).toBeDisabled();
  await page.goto("/history");
  await expect(
    page.locator("summary").filter({ hasText: "95 orders" }),
  ).toBeVisible();
});
test("mobile layout", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/dashboard");
  await expect(page.locator("tbody tr")).toHaveCount(10);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    375,
  );
  await page.getByLabel("Open menu").click();
  await page.getByText("Sender profiles").click();
  await expect(page.getByText("Save profile").first()).toBeVisible();
});
test("origin, session isolation, auth errors and racing exports", async ({
  request,
  playwright,
}) => {
  const headers = { Origin: "http://127.0.0.1:3100" };
  const post = (data: object) => request.post("/api", { headers, data });
  expect(
    (await request.post("/api", { data: { action: "load" } })).status(),
  ).toBe(403);
  expect((await post({ action: "login" })).status()).toBe(400);
  const data = await (await post({ action: "load" })).json();
  expect(data.rows[0]).not.toHaveProperty("email");
  expect(data.rows[0]).not.toHaveProperty("phone");
  const exp = {
    action: "export",
    version: data.version,
    ids: [data.rows[0].id],
  };
  const race = await Promise.all([post(exp), post(exp)]);
  expect(race.map((x) => x.status()).sort()).toEqual([200, 400]);
  expect((await post({ ...exp, version: 1 })).status()).toBe(400);
  const other = await playwright.request.newContext();
  const separate = await (
    await other.post("http://127.0.0.1:3100/api", {
      headers,
      data: { action: "load", org: data.id },
    })
  ).json();
  expect(separate.history).toHaveLength(0);
  expect(separate.id).not.toBe(data.id);
  await other.dispose();
});
