import type { Expense } from "./types";
export const unique = (values: string[]) =>
  [...new Set(values)].sort((a, b) => a.localeCompare(b, "uk"));
const period = (x: Expense) =>
  /^\d{4}-\d{2}/.test(x.date) ? x.date.slice(0, 7) : "Без точного місяця";
// A month-only date represents the entire month, without inventing a day.
export function inRange(date: string, from?: string, to?: string) {
  if (!from && !to) return true;
  if (!/^\d{4}-\d{2}(-\d{2})?$/.test(date)) return false;
  return (
    (!from || date >= from.slice(0, date.length)) &&
    (!to || date <= to.slice(0, date.length))
  );
}

export function spendingBreakdown(rows: Expense[], byTag: boolean) {
  const months = unique(rows.map(period));
  const category = (r: Expense) => r.category || "Без категорії";
  const monthly = new Map<string, Map<string, number>>();
  const slices = new Map<string, number>();
  for (const row of rows) {
    const labels = byTag
      ? row.tags.length
        ? unique(row.tags)
        : ["Без тегів"]
      : [category(row)];
    const cents = Math.round((row.paid ?? 0) * 100);
    const share = Math.floor(cents / labels.length);
    const month = period(row);
    const bucket = monthly.get(month) ?? new Map<string, number>();
    monthly.set(month, bucket);
    labels.forEach((label, index) => {
      const amount = share + Number(index < cents - share * labels.length);
      slices.set(label, (slices.get(label) ?? 0) + amount);
      bucket.set(label, (bucket.get(label) ?? 0) + amount);
    });
  }
  const categories = unique([...slices.keys()]).filter(
    (label) => slices.get(label)! > 0,
  );
  const cats = categories.map((label) => ({
    label,
    value: slices.get(label)! / 100,
  }));
  return { months, monthly, categories, cats };
}
