import JSZip from "jszip";
export const referenceHash =
  "584ee3131d9d17bb637b689d24be791d57ef50cea0acbecf8e2c54146b883675";
export const blankHash =
  "9229ad0870df2cc548bdc8d84229fb7f0d21ebe8a0e22a4ebd9de9cc1c340a3a";
export async function digest(bytes) {
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    (v) => v.toString(16).padStart(2, "0"),
  ).join("");
}
export async function sanitizeMaster(source) {
  if ((await digest(source)) !== referenceHash)
    throw Error("Unrecognized master");
  const z = await JSZip.loadAsync(source);
  const sheet = "xl/worksheets/sheet1.xml",
    strings = "xl/sharedStrings.xml";
  const xml = await z.file(sheet).async("string");
  const sst = await z.file(strings).async("string");
  const end = xml.indexOf("</row>") + 6;
  const body = xml
    .slice(end)
    .replace(
      /<c r="([A-Z]+\d+)"(?: s="(\d+)")?[^>]*>(?:<v>[^<]*<\/v><\/c>)/g,
      (_, r, s) => '<c r="' + r + '"' + (s ? ' s="' + s + '"' : "") + "/>",
    );
  if (/<(?:v|is|f|t)\b/.test(body)) throw Error("Unexpected worksheet values");
  const headers = sst.match(/<si>[\s\S]*?<\/si>/g).slice(0, 39);
  if (headers.length !== 39) throw Error("Unexpected headers");
  const date = new Date("2000-01-01T00:00:00Z");
  z.file(sheet, xml.slice(0, end) + body, { date, createFolders: false });
  z.file(
    strings,
    sst
      .slice(0, sst.indexOf("<si>"))
      .replace('count="649" uniqueCount="301"', 'count="39" uniqueCount="39"') +
      headers.join("") +
      "</sst>",
    { date, createFolders: false },
  );
  const out = await z.generateAsync({
    type: "uint8array",
    compression: "DEFLATE",
  });

  if ((await digest(out)) !== blankHash)
    throw Error("Blank file verification failed");
  return out;
}
