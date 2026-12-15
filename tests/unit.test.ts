import { test, expect } from "vitest";
import { fixtures, initial, status, admin, ship } from "../lib/model";
import { boundedBody } from "../lib/request";
test("bounded streaming retains exact HMAC bytes and rejects overflow without content length", async () => {
  const request = () =>
    new Request("https://test.invalid", { method: "POST", body: "aé" });
  expect(await boundedBody(request(), 3)).toEqual(Buffer.from("aé"));
  expect(await boundedBody(request(), 2)).toBeNull();
});
test("reject merged upload ranges before Excel parsing", async () => {
  const wb = await book();
  const ws = wb.worksheets[0];
  ws.addRow(["Recipient", "Reference"]);
  ws.mergeCells("A2:B2");
  const input = Buffer.from(await wb.xlsx.writeBuffer()).toString("base64");
  await expect(book(input)).rejects.toThrow();
});
import { book, generate } from "../lib/excel";
import { verify, validShop, seal, unseal } from "../lib/shop";
import { createHmac, randomBytes } from "node:crypto";
const s = initial(true),
  p = s.packages[0],
  rows = fixtures(),
  o = rows[0];
const exceptional = {
  cancelled: { ...o, cancelled: true },
  fulfilled: { ...o, fulfillment: "Fulfilled" },
  partial: { ...o, fulfillment: "Partially fulfilled" },
  incomplete: { ...o, postal: "" },
  duplicate: { ...o },
  package: { ...o, exception: true },
};
test("95 eligible and five different boxes", () => {
  expect(rows.filter((o) => !status(o, p).reason)).toHaveLength(95);
  for (const a of [
    "PO Box 1",
    "P.O. Box 2",
    "P O Box 3",
    "Post Office Box 4",
    "Postal Box 5",
    "p.o.box12",
  ]) {
    expect(status({ ...o, line2: a }, p).reason).toBe("PO Box");
    expect(
      status({ ...o, address: a }, { ...p, "PO boxes": "Yes" }).reason,
    ).toBe("");
  }
  expect(status({ ...o, line2: "Unit 32, Apt 5" }, p).reason).toBe("");
});
test("review and exclude", () => {
  expect(
    Object.values(exceptional).map((x, i) => status(x, p, i === 4).label),
  ).toEqual(["Excluded", "Excluded", "Review", "Review", "Excluded", "Review"]);
});
test("role matrix", () =>
  expect(
    ["Owner", "Administrator", "Shipping employee", "Viewer", "fake"].map(
      (r) => [admin(r), ship(r)],
    ),
  ).toEqual([
    [true, true],
    [true, true],
    [false, true],
    [false, false],
    [false, false],
  ]));
test("authorization HMAC, domain and tenant-bound encryption", () => {
  const secret = randomBytes(24).toString("hex"),
    v = "code=a&shop=test.myshopify.com",
    sig = createHmac("sha256", secret).update(v).digest("hex");
  expect(verify(v, sig, secret)).toBe(true);
  expect(verify(v + "x", sig, secret)).toBe(false);
  expect(validShop("test.myshopify.com.invalid")).toBe(false);
  process.env.TOKEN_KEY = randomBytes(32).toString("base64");
  const token = seal(o, "tenant1");
  expect(unseal(token, "tenant1")).toEqual(o);
  expect(() => unseal(token, "tenant2")).toThrow();
});
test("carrier header, styling and injection protection", async () => {
  const wb = await book(),
    ws = wb.worksheets[0];
  ws.addRow([
    "Reference",
    "Name",
    "Origin",
    "Weight",
    "Contact email",
    "Recipient phone",
  ]);
  ws.getCell("B2").font = { bold: true };
  const data = Buffer.from(await wb.xlsx.writeBuffer()).toString("base64");
  const file = await generate(
    {
      name: "custom",
      headers: [],
      map: ["number", "customer", "Sender Company", "Weight", "email", "phone"],
      data,
    },
    [{ ...o, customer: "=2+2" }],
    s.senders[0],
    p,
  );
  await wb.xlsx.load(file as never);
  const out = wb.worksheets[0];
  expect(out.getCell("A2").value).toBe(o.number);
  expect(out.getCell("B2").value).toBe("'=2+2");
  expect(out.getCell("B2").font.bold).toBe(true);
  expect(out.getCell("D2").value).toBe(10);
  expect(out.getCell("C2").value).toBe("Smoke2Snack");
  expect(out.getCell("E2").value).toBe(o.email);
  expect(out.getCell("F2").value).toBe(o.phone);
  expect(out.getCell("F2").numFmt).toBe("@");
  expect(out.getCell("F2").formula).toBeUndefined();
  await expect(book("invalid")).rejects.toThrow();
});
test("required contact validation and replacement templates", async () => {
  for (const invalid of [
    { email: "" },
    { email: "a@b" },
    { phone: "" },
    { phone: "=1+12345678" },
    { phone: "123" },
  ]) {
    expect(status({ ...o, ...invalid }, p).label).toBe("Review");
    await expect(
      generate(s.templates[0], [{ ...o, ...invalid }], s.senders[0], p),
    ).rejects.toThrow();
  }
  await expect(
    generate(
      { ...s.templates[0], map: ["number", "Sender Phone", "Sender Email"] },
      [o],
      s.senders[0],
      p,
    ),
  ).rejects.toThrow();
});
