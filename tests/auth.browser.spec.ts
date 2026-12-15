import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
const work = "qa@example.invalid",
  shop = "fixture.myshopify.com";
async function mockAuth(page: Page, role: string) {
  const actions: string[] = [];
  let assigned: string[] = [];
  const id = randomUUID();
  // Intercept every API call. No Supabase identity, outbound email or real order.
  await page.route("**/*", async (route) => {
    const req = route.request(),
      url = new URL(req.url());
    if (!["localhost", "127.0.0.1"].includes(url.hostname))
      return route.abort();
    if (url.pathname !== "/api")
      return req.method() === "GET" && !url.pathname.startsWith("/api/")
        ? route.continue()
        : route.abort();
    if (req.method() !== "POST") return route.abort();
    const { action, assigned: stores } = req.postDataJSON();
    actions.push(action);
    if (["login", "activate", "recover"].includes(action)) {
      return route.fulfill({
        json: { url: action === "login" ? "/dashboard" : "/login" },
      });
    }
    if (action === "forgot")
      return route.fulfill({ json: { message: "Check your inbox." } });
    if (action === "member") {
      assigned = stores;
      return route.fulfill({
        json: {
          invitation:
            "http://127.0.0.1:3100/register#org=" +
            id +
            "&invitation=" +
            randomUUID(),
        },
      });
    }
    if (action === "load")
      return route.fulfill({
        json: {
          orgs: [id],
          id,
          role,
          email: work,
          shop,
          stores: [shop],
          allowedShop: shop,
          version: 2,
          staff: [],
          members: {},
          audit: [],
          history: [],
          templates: [],
          packages: [],
          senders: [],
          rows: [],
          exportedIds: [],
        },
      });
    return route.abort();
  });
  return { actions, assigned: () => assigned };
}
test("direct login and invitation activation use password only", async ({
  page,
}) => {
  const { actions } = await mockAuth(page, "Shipping employee");
  await page.goto("/register");
  await expect(page.getByText(/Open your private/)).toBeVisible();
  await page.goto(
    "/register#org=" + randomUUID() + "&invitation=" + randomUUID(),
  );
  await page.reload();
  await page.getByLabel("New password").fill("Aa1!" + randomUUID());
  await page.getByRole("button", { name: "Create password" }).click();
  await page.waitForURL("**/login");
  await page.goto("/");
  await page.getByLabel("Work email").fill(work);
  await page
    .getByLabel("Password", { exact: true })
    .fill("Aa1!" + randomUUID());
  await page.getByLabel(/Remember me/).check();
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/dashboard");
  expect(actions.slice(0, 2)).toEqual(["activate", "login"]);
});
test("single authorized store still allows editable Shopify domain", async ({
  page,
}) => {
  await mockAuth(page, "Owner");
  await page.goto("/stores");
  const field = page.getByLabel("Shopify domain");
  await expect(field).toBeEditable();
  await field.fill("second.myshopify.com");
  await expect(field).toHaveValue("second.myshopify.com");
  await expect(page.locator("#approved-stores option")).toHaveAttribute(
    "value",
    shop,
  );
});
test("owner chooses explicit store assignments and confirms before inviting", async ({
  page,
}) => {
  const api = await mockAuth(page, "Owner");
  await page.goto("/employees");
  await page.getByLabel("Employee name").fill("Fictional Employee");
  await page.getByLabel("Work email").fill("new@example.invalid");
  await page.getByRole("checkbox", { name: shop }).check();
  page.once("dialog", (d) => d.dismiss());
  await page.getByRole("button", { name: "Generate invitation link" }).click();
  expect(api.actions).not.toContain("member");
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Generate invitation link" }).click();
  await expect(
    page.getByRole("button", { name: "Copy invitation link" }),
  ).toBeVisible();
  await expect(page.getByLabel("Invitation link", { exact: true })).toHaveValue(
    /register#org=/,
  );
  await expect.poll(api.assigned).toEqual([shop]);
});
test("administrator can manage employees and stores without owner controls", async ({
  page,
}) => {
  await mockAuth(page, "Administrator");
  await page.goto("/employees");
  await expect(
    page.getByRole("heading", { name: "Invite an employee" }),
  ).toBeVisible();
  await expect(
    page.getByLabel("Permission level").locator("option"),
  ).toHaveCount(1);
  await expect(page.getByLabel("Permission level")).toHaveValue(
    "Shipping employee",
  );
  await expect(
    page.getByRole("link", { name: "Employee management" }),
  ).toBeVisible();
  await page.goto("/stores");
  await expect(
    page.getByRole("button", { name: "Connect Shopify Store" }),
  ).toBeEnabled();
  await expect(page.getByRole("button", { name: "Disconnect" })).toBeEnabled();
  await expect(
    page.getByRole("link", { name: "Security settings" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Excel templates" }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Audit logs" })).toBeVisible();
});
test("forgot password uses the reset link without a second factor", async ({
  page,
}) => {
  const { actions } = await mockAuth(page, "Owner");
  await page.goto("/");
  await page.getByText("Forgot password?").click();
  await page.waitForURL("**/forgot");
  await expect(
    page.getByRole("heading", { name: "Reset your password" }),
  ).toBeVisible();
  await page.getByLabel("Work email").fill(work);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText("Check your inbox.")).toBeVisible();
  await page.goto("/forgot?code=" + randomUUID());
  await page.getByLabel("New password").fill("Aa1!" + randomUUID());
  await page.getByRole("button", { name: "Reset password" }).click();
  await page.waitForURL("**/login");
  expect(actions).toEqual(["forgot", "recover"]);
});
