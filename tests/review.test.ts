import { test, expect } from "vitest";
import { fixtures, initial, status, scopedId } from "../lib/model";
import { decide, reviewed, exportFiles, projection } from "../lib/shipping";
import { existsSync, readFileSync } from "node:fs";
import JSZip from "jszip";
import Excel from "exceljs";
import { book } from "../lib/excel";
import { recognize } from "../lib/mapping";

function reviewFixture(line2: string) {
  const s = initial(true),
    org = "test-org",
    shop = "test-only.myshopify.com",
    actor = "reviewer@example.invalid";
  s.stores = { [shop]: "unused" };
  s.defaults = { [shop]: { template: 0, index: 0, sender: 0 } };
  const order = { ...fixtures()[0], line2 };
  const profile = s.packages[0];
  const answer = {
    Token: reviewed(s, org, shop, order).reviewToken!,
    Decision: "approve",
    Reason: "Verified carrier acceptance.",
  };
  return { s, org, shop, actor, order, answer, profile };
}

test("order list reports the shipping restriction and conceals recipient contacts", () => {
  const { s, org, shop, order } = reviewFixture("PO Box 543");
  const [row] = projection(s, org, shop, [order], true).rows;
  expect(row.delivery.classification).toBe("CONFIRMED_PO_BOX");
  expect(row).not.toHaveProperty("email");
  expect(row).not.toHaveProperty("phone");
});

test.each(["Box #111", "Parcel locker 8"])(
  "review of %s is tied to shipping destination, store, actor, time and profile",
  (line) => {
    const { s, org, shop, actor, order, answer, profile } = reviewFixture(line);
    const decideAs = (role: string, input = answer) =>
      decide(s, org, shop, order, profile, actor, role, input);
    const check = (candidate = order) =>
      status(reviewed(s, org, shop, candidate), profile);
    expect(check().label).toBe("Review");
    expect(() => decideAs("Shipping employee")).toThrow();
    expect(() =>
      decideAs("Administrator", { ...answer, Reason: " " }),
    ).toThrow();
    expect(() =>
      decideAs("Administrator", { ...answer, Decision: "" }),
    ).toThrow();
    expect(() =>
      decideAs("Administrator", { ...answer, Token: "stale" }),
    ).toThrow();
    decideAs("Administrator", { ...answer, Decision: "hold" });
    expect(check().label).toBe("Review");
    const event = decideAs("Administrator");
    expect(event).toContain("approve");
    expect(event).not.toContain(line);
    const record = Object.values(s.reviews![shop])[0];
    expect(record.by).toBe(actor);
    expect(record.explanation).toBe(answer.Reason);
    expect(Date.parse(record.time)).toBeGreaterThan(0);
    expect(check().label).toBe("Eligible");
    expect(check({ ...order, address: "24 Test Drive" }).label).toBe("Review");
    expect(check({ ...order, line2: "Box 789" }).label).toBe("Review");
    expect(check({ ...order, postal: "M3A 1A1" }).label).toBe("Review");
    expect(
      status(reviewed(s, org, shop, order), { ...profile, Name: "New profile" })
        .label,
    ).toBe("Review");
    expect(
      status(reviewed(s, org, "other.myshopify.com", order), profile).label,
    ).toBe("Review");
    expect(status(reviewed(s, "other-org", shop, order), profile).label).toBe(
      "Review",
    );
    record.time = new Date(Date.now() - 31 * 86400000).toISOString();
    expect(check().label).toBe("Review");
  },
);

test("confirmed PO boxes cannot be approved on an unsupported profile", () => {
  const { s, org, shop, actor, order, answer, profile } =
    reviewFixture("PO Box 999");
  expect(() =>
    decide(s, org, shop, order, profile, actor, "Owner", answer),
  ).toThrow();
  expect(status(reviewed(s, org, shop, order), profile).label).toBe("Excluded");
  expect(
    status(reviewed(s, org, shop, order), { ...profile, "PO boxes": "Yes" })
      .label,
  ).toBe("Eligible");
});

test.each(["repeat", "regenerate"])(
  "backend blocks %s when a previous address becomes ineligible",
  async (Mode) => {
    const { s, org, shop, actor, order, answer, profile } =
      reviewFixture("PMB 123");
    const ids = [order.id];
    const source = new Map([[shop, [order]]]);
    const employee = "Shipping employee";
    await expect(
      exportFiles(s, org, actor, employee, { ids, shop, fields: {} }, source),
    ).rejects.toThrow();
    expect(s.history).toHaveLength(0);
    decide(s, org, shop, order, profile, actor, "Owner", answer);
    await exportFiles(
      s,
      org,
      actor,
      employee,
      { ids, shop, fields: {} },
      source,
    );
    const batch = s.history[0].id;
    const args = {
      ids,
      shop,
      batch,
      fields: { Mode, Reason: "Lost original file." },
    };
    await expect(
      exportFiles(s, org, actor, employee, args, source),
    ).rejects.toThrow();
    await expect(
      exportFiles(
        s,
        org,
        actor,
        "Administrator",
        { ...args, fields: { Mode, Reason: "  " } },
        source,
      ),
    ).rejects.toThrow();
    await expect(
      exportFiles(
        s,
        org,
        actor,
        "Owner",
        { ...args, batch: crypto.randomUUID() },
        source,
      ),
    ).rejects.toThrow();
    for (const line2 of ["PO Box 123", "PMB 124", "APO AE 12345"]) {
      const fresh = new Map([[shop, [{ ...order, line2 }]]]);
      await expect(
        exportFiles(s, org, actor, "Owner", args, fresh),
      ).rejects.toThrow();
      expect(s.history).toHaveLength(1);
    }
    const result = await exportFiles(
      s,
      org,
      actor,
      "Administrator",
      args,
      source,
    );
    expect(result.audit).toContain(batch);
    expect(result.audit).not.toContain(order.address);
    expect(s.history[0].result).toBe(
      Mode === "repeat" ? "Re-exported" : "Regenerated",
    );
    expect(s.history[0].parent).toBe(batch);
    expect(s.history[0].reason).toBe(args.fields.Reason);
  },
);

test("combined batches isolate equal order IDs and abort the whole operation on a held destination", async () => {
  const { s, org, shop, actor, order } = reviewFixture("Suite 100");
  const other = "second-test.myshopify.com";
  s.stores[other] = "unused";
  s.defaults![other] = { template: 0, index: 0, sender: 0 };
  const a = scopedId(shop, order.id),
    b = scopedId(other, order.id);
  const args = { ids: [a, b], shop: "*", fields: {} };
  const source = new Map([
    [shop, [order]],
    [other, [{ ...order, line2: "Box 44" }]],
  ]);
  const ops = () =>
    exportFiles(s, org, actor, "Shipping employee", args, source);
  await expect(ops()).rejects.toThrow();
  expect(s.history).toHaveLength(0);
  source.set(other, [order]);
  const { file, response } = await ops();
  expect(response.headers.get("Content-Type")).toBe("application/zip");
  const zip = await JSZip.loadAsync(file);
  expect(Object.keys(zip.files)).toHaveLength(2);
  expect(s.history.map((h) => h.shop).sort()).toEqual([shop, other].sort());
  expect(projection(s, org, shop, [order], true).exportedIds).toEqual([a]);
  expect(projection(s, org, other, [order], true).exportedIds).toEqual([b]);
  await expect(ops()).rejects.toThrow();
  expect(s.history).toHaveLength(2);
});

const blank = "website order 11_19.blank.xlsx";
test.skipIf(!existsSync(blank))(
  "851 shipments produce a full carrier workbook and one additional row, guarded by one batch",
  async () => {
    const { s, org, shop, actor, order } = reviewFixture("Unit 2");
    const data = readFileSync(blank).toString("base64");
    const headers = (
      (await book(data)).worksheets[0].getRow(1).values as string[]
    ).slice(1);
    s.templates.push({
      name: "Synthetic Master",
      headers,
      map: headers.map(recognize),
      master: true,
      data,
    });
    s.defaults![shop].template = 1;
    const rows = Array.from({ length: 851 }, (_, i) => ({
      ...order,
      id: "qa-" + i,
      number: "#QA-" + i,
    }));
    const run = () =>
      exportFiles(
        s,
        org,
        actor,
        "Shipping employee",
        { ids: rows.map((o) => o.id), shop, fields: {} },
        new Map([[shop, rows]]),
      );
    const { file } = await run();
    const zip = await JSZip.loadAsync(file);
    const sheets = Object.values(zip.files);
    expect(sheets).toHaveLength(2);
    const numbers: string[] = [];
    for (const sheet of sheets) {
      const wb = new Excel.Workbook();
      await wb.xlsx.load(await sheet.async("arraybuffer"));
      const ws = wb.worksheets[0];
      expect(ws.rowCount).toBe(851);
      expect(ws.columnCount).toBe(39);
      expect(ws.getRow(1).values).toEqual([, ...headers]);
      for (let i = 2; i <= 851; i++)
        if (ws.getCell(i, 31).text) numbers.push(ws.getCell(i, 31).text);
    }
    expect(numbers).toEqual(rows.map((o) => o.number));
    expect(s.history).toHaveLength(1);
    expect(s.history[0].files).toBe(2);
    expect(s.history[0].orders).toHaveLength(851);
    await expect(run()).rejects.toThrow();
  },
  30000,
);
