import Excel from "exceljs";
import JSZip from "jszip";
import { createHash } from "node:crypto";
export function isMaster(data?: string) {
  return (
    !!data &&
    createHash("sha256").update(Buffer.from(data, "base64")).digest("hex") ===
      "9229ad0870df2cc548bdc8d84229fb7f0d21ebe8a0e22a4ebd9de9cc1c340a3a"
  );
}
import { Open } from "unzipper";
import { Fields, Order, Template, validMapping, status } from "./model";
export async function book(data?: string) {
  const wb = new Excel.Workbook();
  if (data) {
    const b = Buffer.from(data, "base64");
    if (b.length > 1000000) throw Error();
    const zip = await Open.buffer(b);
    if (
      zip.files.length > 120 ||
      zip.files.reduce((n, f) => n + f.uncompressedSize, 0) > 8000000
    )
      throw Error();
    const names = new Set<string>();
    for (const f of zip.files) {
      if (
        names.has(f.path.toLowerCase()) ||
        f.path.startsWith("/") ||
        f.path.includes("/./")
      )
        throw Error();
      names.add(f.path.toLowerCase());
      if (f.type === "Directory") continue;
      if (
        !/^[\w./[\]-]+$/.test(f.path) ||
        f.path.includes("..") ||
        !/\.(xml|rels)$/i.test(f.path)
      )
        throw Error();
      const parts: Buffer[] = [];
      let size = 0;
      for await (const part of f.stream()) {
        size += part.length;
        if (size > f.uncompressedSize) throw Error();
        parts.push(part);
      }
      if (size !== f.uncompressedSize) throw Error();
      const xml = Buffer.concat(parts).toString();
      if (xml.includes("\0")) throw Error();
      // A tiny merged range declaration can allocate a full Excel grid before
      // the post-load row count is available. Only the digest-pinned blank
      // carrier template may contain the known drawing declaration.
      if (
        !isMaster(data) &&
        /<(?:\w+:)?(?:mergeCell|oleObject|externalLink|drawing|tablePart)\b/i.test(
          xml,
        )
      )
        throw Error();
      if (
        /<!DOCTYPE|TargetMode\s*=\s*["']External|<(?:\w+:)?(?:f|formula\d*|definedName|hyperlink)\b|macroEnabled/i.test(
          xml,
        )
      )
        throw Error();
    }
    await wb.xlsx.load(b as never);
    if (wb.worksheets.length !== 1) throw Error();
    const s = wb.worksheets[0];
    if (
      !s ||
      s.columnCount > 80 ||
      (s.rowCount > 2 && !isMaster(data)) ||
      s.getRow(2).hasValues ||
      !s.getRow(1).hasValues
    )
      throw Error();
  } else wb.addWorksheet("Shipments");
  return wb;
}
// Retain only the documented two-row layout. Discard source properties,
// comments, revision history, hidden sheets and unused shared strings.
export async function cleanTemplate(source: Excel.Worksheet) {
  const wb = new Excel.Workbook();
  const target = wb.addWorksheet(source.name);
  for (let column = 1; column <= source.columnCount; column++) {
    const width = source.getColumn(column).width;
    if (width) target.getColumn(column).width = width;
    const header = source.getCell(1, column).text;
    if (!header.trim() || header.length > 200) throw Error();
    target.getCell(1, column).value = header;
    for (const row of [1, 2]) {
      target.getCell(row, column).style = source.getCell(row, column).style;
      if (source.getRow(row).height)
        target.getRow(row).height = source.getRow(row).height;
    }
  }
  const data = Buffer.from(await wb.xlsx.writeBuffer()).toString("base64");
  await book(data);
  return data;
}
export async function generate(
  t: Template,
  orders: Order[],
  from: Fields,
  p: Fields,
) {
  if (
    !validMapping(t.map) ||
    orders.some(
      (o) =>
        status(
          { ...o, contactIssue: undefined, phoneIssue: undefined },
          p,
          false,
          t.map.includes("email"),
        ).reason,
    )
  )
    throw Error("Check carrier contacts and template mapping.");
  const master = isMaster(t.data);
  if (
    master &&
    (orders.length > 850 ||
      p["Dimension unit"] !== "in" ||
      !p["Number of packages"])
  )
    throw Error("Verify master package settings");
  const senderValues = Object.fromEntries(
    Object.entries(from).map(([k, v]) => ["Sender " + k, v]),
  );
  const numeric = new Set([
    "Number of packages",
    "Weight",
    "Length",
    "Width",
    "Height",
  ]);
  function rowValues(o: Order) {
    const values = { ...o, ...p, ...senderValues } as unknown as Fields;
    return t.map.map((k, j) => {
      const value = k === "fixed" ? (t.fixed?.[j] ?? "") : (values[k] ?? "");
      if (k === "phone" || k === "email") return value.trim();
      if (numeric.has(k) && value !== "") return Number(value);
      return /^[\s]*[=+\-@]/.test(value) ? "'" + value : value;
    });
  }
  if (master) {
    // Only the exact, sanitized SHA-256 match can avoid ExcelJS parsing.
    if (t.map.length !== 39 || t.headers.length !== 39)
      throw Error("Check master columns.");
    const letters = t.map.map(
      (_, j) => (j >= 26 ? "A" : "") + String.fromCharCode(65 + (j % 26)),
    );
    // Only the byte-pinned, sanitized master follows this layout-specific path.
    // Keep styles, print settings, theme, sheet relationships and blank rows intact.
    const zip = await JSZip.loadAsync(Buffer.from(t.data!, "base64"));
    const sheet = "xl/worksheets/sheet1.xml";
    const xml = await zip.file(sheet)!.async("string");
    const output = xml.replace(
      /<row r="(\d+)"[^>]*>[\s\S]*?<\/row>/g,
      (row: string, n: string) => {
        if (+n === 1 || +n > orders.length + 1) return row;
        const styles = new Map(
          Array.from(row.matchAll(/<c r="([A-Z]+\d+)"([^>]*?)\/>/g), (m) => [
            m[1],
            m[2],
          ]),
        );
        const cells = rowValues(orders[+n - 2]).map((v, i) => {
          const r = letters[i] + n;
          const start = '<c r="' + r + '"' + (styles.get(r) ?? "");
          if (v === "" || v == null) return styles.has(r) ? start + "/>" : "";
          if (typeof v === "number") return start + "><v>" + v + "</v></c>";
          const text = String(v)
            .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
            .replaceAll("&", "&amp;")
            .replaceAll("<", "&lt;")
            .replaceAll(">", "&gt;");
          return (
            start +
            ' t="inlineStr"><is><t xml:space="preserve">' +
            text +
            "</t></is></c>"
          );
        });
        return row.slice(0, row.indexOf(">") + 1) + cells.join("") + "</row>";
      },
    );
    zip.file(sheet, output, { createFolders: false });
    return zip.generateAsync({
      type: "nodebuffer",
      compression: "DEFLATE",
      compressionOptions: { level: 1 },
    });
  }
  const wb = await book(t.data),
    s = wb.worksheets[0];
  if (!t.data) {
    s.addRow(t.headers);
    s.columns.forEach((c) => (c.width = 22));
    s.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
    s.getRow(1).fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF193358" },
    };
    s.views = [{ state: "frozen", ySplit: 1 }];
  }
  orders.forEach((o, i) => {
    rowValues(o).forEach((v, j) => {
      const cell = s.getCell(i + 2, j + 1);
      if (i) cell.style = s.getCell(2, j + 1).style;
      if (["phone", "email"].includes(t.map[j])) cell.numFmt = "@";
      cell.value = v;
    });
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}
