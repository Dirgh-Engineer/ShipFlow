import { test, expect } from "@playwright/test";
import Excel from "exceljs";
import { existsSync } from "node:fs";
test("39-column blank master, verified profile and no recipient email", async ({
  page,
}) => {
  const blank = "website order 11_19.blank.xlsx";
  test.skip(!existsSync(blank), "Generate the private master fixture first");
  await page.goto("/templates");
  await page.getByLabel("Excel file").setInputFiles(blank);
  await page.getByLabel("Template name").fill("Website carrier");
  await expect(
    page.getByRole("combobox", { name: "REFERENCE", exact: true }),
  ).toHaveValue("number");
  await expect(page.getByLabel("recipientContactNumber")).toHaveValue("phone");
  await page.getByLabel("shipmentType").selectOption("fixed");
  await page.getByLabel("Fixed value for shipmentType").fill("QA");
  await page.getByText("Save template").click();
  await expect(
    page.getByText("Website carrier", { exact: false }),
  ).toBeVisible();
  await page.goto("/stores");
  await page.getByLabel("Default template").selectOption("1");
  await page.getByLabel("Default sender").selectOption("0");
  await page.getByLabel("Default package").selectOption("0");
  await page.getByText("Save defaults").click();
  await expect(page.getByText("Changes saved.")).toBeVisible();
  await page.goto("/orders");
  await page.getByRole("checkbox", { name: "#1100" }).check();
  await page.getByText("Export Excel (1)").click();
  await expect(page.getByRole("dialog")).toContainText("customsValue");
  const download = page.waitForEvent("download");
  await page.getByText("Download Excel").click();
  const wb = new Excel.Workbook();
  await wb.xlsx.readFile(await (await download).path());
  expect(wb.worksheets[0].columnCount).toBe(39);
  expect(wb.worksheets[0].getCell("AE2").text).toBe("#1100");
  expect(wb.worksheets[0].getCell("B2").text).toBe("QA");
});
test("custom carrier mapping and confirmed repeat export", async ({ page }) => {
  const w = new Excel.Workbook();
  w.addWorksheet("Carrier").addRow([
    "Reference",
    "Deliver to",
    "Contact email",
    "Recipient phone",
    "Service",
  ]);
  await page.goto("/templates");
  await page.getByLabel("Excel file").setInputFiles({
    name: "carrier.xlsx",
    mimeType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: Buffer.from(await w.xlsx.writeBuffer()),
  });
  await page.getByLabel("Template name").fill("Test Carrier");
  await expect(page.getByLabel("Reference")).toHaveValue("number");
  await expect(page.getByLabel("Recipient phone")).toHaveValue("phone");
  await page.getByLabel("Service").selectOption("fixed");
  await page.getByLabel("Fixed value for Service").fill("TEST");
  await page.getByLabel("Deliver to").selectOption("address");
  await page.getByLabel("Contact email").selectOption("email");
  await page.getByLabel("Recipient phone").selectOption("phone");
  await page.getByText("Save template").click();
  await expect(page.getByText(/Test Carrier/)).toBeVisible();
  await page.goto("/stores");
  await page.getByLabel("Default template").selectOption("1");
  await page.getByLabel("Default sender").selectOption("0");
  await page.getByLabel("Default package").selectOption("0");
  await page.getByText("Save defaults").click();
  await expect(page.getByText("Changes saved.")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Default template")).toHaveValue("1");
  await page.goto("/orders");
  await page.getByRole("checkbox", { name: "#1100" }).check();
  await page.getByText("Export Excel (1)").click();
  await expect(page.getByRole("dialog").getByLabel("Template")).toHaveValue(
    "1",
  );
  await expect(page.getByRole("dialog")).toContainText("5 excluded");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByText("Export Excel (1)").click();
  const download = page.waitForEvent("download");
  await page.getByText("Download Excel").click();
  await w.xlsx.readFile(await (await download).path());
  expect(w.worksheets[0].getCell("B2").text).toBe("128 Maple Street");
  expect(w.worksheets[0].getCell("C2").text).toBe("order0@example.com");
  expect(w.worksheets[0].getCell("D2").text).toBe("+16045550100");
  expect(w.worksheets[0].getCell("E2").text).toBe("TEST");
  await page.goto("/history");
  await page.locator("summary").first().click();
  await page.getByText("Review re-export").click();
  await expect(page.getByText("Confirm re-export")).toBeDisabled();
  await page
    .getByLabel("Reason without customer details")
    .fill("Synthetic carrier retry");
  const again = page.waitForEvent("download");
  await page.getByText("Confirm re-export").click();
  await again;
  await expect(
    page.locator(".day .pill").filter({ hasText: "Re-exported" }),
  ).toHaveCount(1);
  await expect(page.locator(".day")).toContainText("Synthetic carrier retry");
});
