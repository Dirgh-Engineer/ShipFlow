import { test, expect } from "@playwright/test";
import JSZip from "jszip";
import { readFileSync } from "node:fs";
test("combined dashboard defaults, store-scoped review, split download and filter", async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ "x-fixture": "multi" });
  await page.goto("/dashboard");
  await page.getByLabel("Store", { exact: true }).selectOption("*");
  await expect(page.locator(".metric").first()).toContainText("200");
  await page.getByLabel("Delivery checks").selectOption("SUSPECTED_PO_BOX");
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await expect(page.locator("tbody input")).toBeDisabled();
  await page.getByText("Review address").click();
  await page.getByLabel("Decision").selectOption("approve");
  await page.getByLabel("Explanation").fill("Synthetic carrier confirmation");
  await page.getByText("Save review").click();
  await expect(page.getByText("Changes saved.")).toBeVisible();
  // Selecting the same scope again starts a second fetch that can reset search.
  await expect(page.getByLabel("Store", { exact: true })).toHaveValue("*");
  await expect(page.locator(".metric").first()).toContainText("200");
  await page.getByPlaceholder("Search order number").fill("#1100");
  await expect(page.locator("tbody tr")).toHaveCount(2);
  await page.getByText("Select all eligible").click();
  await page.getByText("Export Excel (2)").click();
  const download = page.waitForEvent("download");
  await page.getByText("Download Excel").click();
  const zip = await JSZip.loadAsync(
    readFileSync(await (await download).path()),
  );
  expect(Object.keys(zip.files)).toHaveLength(2);
});
test("employee cannot browse other stores or see administration", async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ "x-fixture": "employee" });
  await page.setViewportSize({ width: 820, height: 1024 });
  await page.goto("/orders");
  await expect(page.locator("tbody tr")).toHaveCount(10);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    820,
  );
  await expect(
    page.getByLabel("Store", { exact: true }).locator("option"),
  ).toHaveCount(1);
  await page.getByLabel("Open menu").click();
  await expect(
    page.locator(
      'nav a[href="/employees"],nav a[href="/stores"],nav a[href="/audit"]',
    ),
  ).toHaveCount(0);
  await page.goto("/employees");
  await expect(
    page.getByText("Access restricted.", { exact: false }),
  ).toBeVisible();
});
test("employee API rejects alternate stores, profile changes, overrides and repeats", async ({
  request,
}) => {
  const headers = { Origin: "http://127.0.0.1:3100", "x-fixture": "employee" };
  const post = (data: object) => request.post("/api", { headers, data });
  const result = await post({ action: "load", shop: "*", page: "orders" });
  expect(result.status()).toBe(200);
  const data = await result.json();
  expect(data.stores).toEqual(["fixture.myshopify.com"]);
  expect(JSON.stringify(data)).not.toContain("other.myshopify.com");
  for (const action of [
    "member",
    "connect",
    "disconnect",
    "defaults",
    "sender",
    "package",
    "template",
    "review",
    "inspect",
  ])
    expect((await post({ action, version: data.version })).status()).toBe(400);
  for (const page of ["history", "orders", "dashboard"])
    expect(
      (
        await post({ action: "load", page, shop: "other.myshopify.com" })
      ).status(),
    ).toBe(400);
  const attempt = {
    action: "export",
    version: data.version,
    shop: "*",
    ids: [data.rows[0].id],
  };
  expect(
    (
      await post({
        ...attempt,
        ids: [data.rows[0].id.replace("fixture.", "other.")],
      })
    ).status(),
  ).toBe(400);
  expect(
    (
      await post({ ...attempt, batch: "efb83420-bc3c-4b1d-9d0d-24d9bf8cf51a" })
    ).status(),
  ).toBe(400);
  expect((await post(attempt)).status()).toBe(200);
});
