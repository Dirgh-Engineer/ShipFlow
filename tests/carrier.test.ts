import { test, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import Excel from "exceljs";
import JSZip from "jszip";
import { initial, fixtures, status } from "../lib/model";
import { book, generate, isMaster } from "../lib/excel";
import { recognize, mappingIssues, selection } from "../lib/mapping";
import { forReview } from "../lib/privacy";
const blank = "website order 11_19.blank.xlsx";
const original = join(homedir(), "Downloads", "website order 11_19.xlsx");
test.skipIf(!existsSync(blank) || !existsSync(original))(
  "original master matches blank and exported XML layout without previous shipments",
  async () => {
    const data = readFileSync(blank).toString("base64");
    expect(isMaster(data)).toBe(true);
    const sheet = (await book(data)).worksheets[0];
    expect(sheet.rowCount).toBe(851);
    expect(sheet.columnCount).toBe(39);
    for (let i = 2; i <= 851; i++)
      if (sheet.getRow(i).hasValues) throw Error("Unsanitized data row");
    const headers = sheet.getRow(1).values as string[];
    const h = headers.slice(1),
      map = h.map(recognize);
    expect(map[30]).toBe("number");
    expect(map[13]).toBe("phone");
    expect(map.includes("email")).toBe(false);
    expect(mappingIssues(h, map, [], true)).toEqual([]);
    map[1] = "fixed";
    expect(mappingIssues(h, map, [], true)).toHaveLength(1);
    const d = initial(true),
      a = {
        ...fixtures()[0],
        number: "#ABC-001",
        email: "",
        line2: "Apt <3> & 4",
      };
    const b = await generate(
      {
        name: "carrier",
        headers: h,
        map,
        data,
        master: true,
        fixed: ["", "QA"],
      },
      [a, fixtures()[1]],
      d.senders[0],
      d.packages[0],
    );
    const wb = new Excel.Workbook();
    await wb.xlsx.load(b as never);
    const out = wb.worksheets[0];
    expect(out.getCell("AE2").value).toBe(a.number);
    expect(out.getCell("N2").text).toBe(a.phone);
    expect(out.getCell("P2").text).toBe(a.line2);
    expect(out.getCell("B3").text).toBe("QA");
    expect(out.getCell("V2").value).toBe(1);
    expect(out.getCell("W2").value).toBe(10);
    expect(out.getCell("AK2").text).toBe("");
    expect(out.getRow(1).values).toEqual(headers);
    expect(out.columnCount).toBe(39);
    const src = await JSZip.loadAsync(readFileSync(original)),
      dst = await JSZip.loadAsync(b);
    expect(Object.keys(dst.files).sort()).toEqual(
      Object.keys(src.files).sort(),
    );
    for (const f of Object.keys(src.files)) {
      if (f.endsWith("sharedStrings.xml")) continue;
      const layout = (x: string) =>
        x.replace(
          /<row r="([2-9]|\d{2,})"([^>]*)>[\s\S]*?<\/row>/g,
          (_, i, attrs) => '<row r="' + i + '"' + attrs + ">",
        );
      expect(
        layout(await src.file(f)!.async("string")) ===
          layout(await dst.file(f)!.async("string")),
      ).toBe(true);
    }
    for (const address of ["A2", "B2", "P2", "N2", "AE2", "W3", "AM3", "Q851"])
      expect(out.getCell(address).style).toEqual(sheet.getCell(address).style);
  },
);
test("template-specific screening and store-scoped defaults", () => {
  const d = initial(true),
    s = { ...d, defaults: { a: { index: 2, template: 1, sender: 3 } } };
  const o = { ...fixtures()[0], email: "" };
  expect(status(forReview(o), d.packages[0], false, false).reason).toBe("");
  expect(status(forReview(o), d.packages[0]).reason).toContain("email");
  expect(
    status(forReview(fixtures()[4]), d.packages[0], false, false).reason,
  ).toBe("PO Box");
  expect(selection(s, "a", "Shipping employee")).toEqual(s.defaults.a);
  expect(selection(s, "a", "Shipping employee", { template: 0 })).toBeNull();
  expect(selection(s, "b", "Shipping employee")?.template).toBe(0);
  expect(
    mappingIssues(["REFERENCE ", "Recipient Phone"], ["number", "phone"]),
  ).toEqual([]);
});
