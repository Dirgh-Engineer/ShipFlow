import { businessDay, type Batch, type Fields } from "./model";
export function historyGroups(history: Batch[], filter: Fields) {
  const months = new Map<string, Map<string, Batch[]>>();
  for (const b of [...history].sort((a, b) => b.time.localeCompare(a.time))) {
    const date = businessDay(b.time),
      month = date.slice(0, 7);
    if (
      (filter.start && date < filter.start) ||
      (filter.end && date > filter.end) ||
      (filter.shop && b.shop !== filter.shop) ||
      (filter.by && b.by !== filter.by) ||
      (filter.result && b.result !== filter.result) ||
      (filter.order &&
        !b.orders.some((o) =>
          o.number.toLowerCase().includes(filter.order.toLowerCase()),
        ))
    )
      continue;
    const days = months.get(month) ?? new Map<string, Batch[]>();
    const list = days.get(date) ?? [];
    list.push(b);
    days.set(date, list);
    months.set(month, days);
  }
  return [...months].map(([month, group]) => {
    const days = [...group].map(([date, list]) => ({
      date,
      list,
      count: list.reduce((n, b) => n + b.orders.length, 0),
    }));
    return {
      month,
      days,
      count: days.reduce((n, d) => n + d.count, 0),
      batches: days.reduce((n, d) => n + d.list.length, 0),
    };
  });
}
