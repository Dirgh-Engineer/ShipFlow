import { readFileSync, writeFileSync } from "node:fs";
import { sanitizeMaster } from "../lib/blank.mjs";
writeFileSync(
  "website order 11_19.blank.xlsx",
  await sanitizeMaster(readFileSync(process.argv[2])),
  { flag: "wx" },
);
