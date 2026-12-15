import { test, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { fixtures, initial } from "../lib/model";
import { generate, book, isMaster } from "../lib/excel";
import { recognize } from "../lib/mapping";

const file = "website order 11_19.blank.xlsx";
// Diagnostic only. Desktop Node process CPU is not a measurement of workerd quotas.
test.skipIf(!existsSync(file))(
  "local synthetic master export CPU probe",
  async () => {
    const data = readFileSync(file).toString("base64");
    expect(isMaster(data)).toBe(true);
    const sheet = (await book(data)).worksheets[0];
    const headers = (sheet.getRow(1).values as string[]).slice(1);
    const template = {
      name: "QA",
      master: true,
      headers,
      map: headers.map(recognize),
      data,
    };
    const state = initial(true),
      source = fixtures()[0];
    const p = {
      ...state.packages[0],
      "Number of packages": "1",
      Weight: "10",
      Length: "14",
      Height: "14",
      Width: "14",
      Description: "Pops and Candies",
    };
    for (const count of [1, 100, 850]) {
      const rows = Array.from({ length: count }, (_, i) => ({
        ...source,
        id: "qa-" + i,
        number: "#QA-" + i,
      }));
      const start = process.cpuUsage();
      const output = await generate(template, rows, state.senders[0], p);
      const duration = process.cpuUsage(start);
      console.log({
        rows: count,
        bytes: output.length,
        localProcessCpuMs: Math.round((duration.user + duration.system) / 1000),
      });
      expect(output.byteLength).toBeGreaterThan(0);
    }
  },
  30000,
);
