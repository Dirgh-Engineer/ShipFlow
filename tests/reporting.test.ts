import { it, expect } from "vitest";
import { businessDay, type Batch } from "../lib/model";
import { historyGroups } from "../lib/reporting";
const batch: Batch = {
  id: "1",
  shop: "One",
  time: "2026-01-01T07:55:00Z",
  by: "one@example.invalid",
  template: "Original",
  orders: [{ id: "a", number: "#A1" }],
  result: "Exported",
};
const history = [
  batch,
  {
    ...batch,
    id: "2",
    by: "two@example.invalid",
    shop: "Two",
    time: "2026-01-01T08:15:00Z",
    result: "Regenerated",
  },
  {
    ...batch,
    id: "3",
    time: "2026-01-01T08:16:00Z",
    orders: [
      { id: "b", number: "#B2" },
      { id: "c", number: "#C3" },
    ],
  },
];
it("Pacific days use the named timezone over year boundaries", () => {
  expect(businessDay(batch.time)).toBe("2025-12-31");
  const grouped = historyGroups(history, {});
  expect(grouped.map((m) => [m.month, m.batches, m.count])).toEqual([
    ["2026-01", 2, 3],
    ["2025-12", 1, 1],
  ]);
  expect(grouped[0].days[0].count).toBe(3);
});
it("inclusive date range, status, employee, store and order filters", () => {
  const filters = {
    start: "2026-01-01",
    end: "2026-01-01",
    by: "two@example.invalid",
    shop: "Two",
    result: "Regenerated",
    order: "a1",
  };
  expect(
    historyGroups(history, filters)[0].days[0].list.map((b) => b.id),
  ).toEqual(["2"]);
  for (const k of ["shop", "result", "order", "by"])
    expect(
      historyGroups(history, { ...filters, [k]: "no match" }),
    ).toHaveLength(0);
  expect(historyGroups(history, { start: "2026-01-02" })).toHaveLength(0);
});
