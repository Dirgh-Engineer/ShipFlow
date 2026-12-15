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
    const { action, code, assigned: stores } = req.postDataJSON();
    actions.push(action);
    if (["login", "activate", "recover"].includes(action)) {
      const svg = Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="30" height="30"/></svg>',
      ).toString("base64");
      return route.fulfill({
        json: {
          mfa: true,
          recovery: action === "recover",
          qr:
            action === "activate"
              ? "data:image/svg+xml;base64," + svg
              : undefined,
        },
      });
    }
    if (action === "mfa")
      return code === "123456"
        ? route.fulfill({ json: { url: "/account" } })
        : route.fulfill({ status: 400, json: { error: "Code rejected." } });
    if (action === "forgot")
      return route.fulfill({ json: { message: "Check your inbox." } });
    if (action === "member") {
      if (req.postDataJSON().stepCode !== "123456")
        return route.fulfill({ status: 428, json: { requireMfa: true } });
      assigned = stores;
      return route.fulfill({ json: { message: "Invitation queued." } });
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
test("invitation activation and QR enrollment must complete MFA before account display", async ({
  page,
}) => {
  const { actions } = await mockAuth(page, "Shipping employee");
  await page.goto("/register");
  await page.getByLabel("Work email").fill(work);
  await page.getByLabel("Email code").fill("654321");
  await page.getByLabel("New password").fill("Aa!7" + randomUUID());
  await page.getByRole("button", { name: "Activate invitation" }).click();
  await expect(
    page.getByAltText("Scan once to enroll your authenticator"),
  ).toBeVisible();
  expect(actions).toEqual(["activate"]);
  await page.getByLabel("Authenticator code").fill("111111");
  await page.getByRole("button", { name: "Verify and sign in" }).click();
  await expect(page.getByText("Code rejected.", { exact: true })).toBeVisible();
  await page.getByLabel("Authenticator code").fill("123456");
  await page.getByRole("button", { name: "Verify and sign in" }).click();
  await expect(page.getByRole("heading", { name: work })).toBeVisible();
  expect(actions).toContain("load");
  await expect(
    page.getByRole("link", { name: "Employee management" }),
  ).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Excel templates" })).toHaveCount(
    0,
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
  await page.getByRole("button", { name: "Send invitation" }).click();
  expect(api.actions).not.toContain("member");
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Send invitation" }).click();
  await page.getByLabel("Current authenticator code").fill("123456");
  await page.getByRole("button", { name: "Verify and continue" }).click();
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
test("recovery requires OTP, authenticator and new 15-character password", async ({
  page,
}) => {
  const { actions } = await mockAuth(page, "Owner");
  await page.goto("/forgot");
  await page.getByLabel("Work email").fill(work);
  await page.getByRole("button", { name: "Send recovery code" }).click();
  await expect(page.getByLabel("Email code")).toBeVisible();
  await page.getByLabel("Work email").fill(work);
  await page.getByLabel("Email code").fill("654321");
  await page.getByRole("button", { name: "Verify email" }).click();
  await expect(page.getByLabel("New password")).toHaveAttribute(
    "minlength",
    "15",
  );
  await page.getByLabel("New password").fill("Aa!7" + randomUUID());
  await page.getByLabel("Authenticator code").fill("123456");
  await page.getByRole("button", { name: "Reset password" }).click();
  await expect(page.getByRole("heading", { name: work })).toBeVisible();
  expect(actions.slice(0, 3)).toEqual(["forgot", "recover", "mfa"]);
});
