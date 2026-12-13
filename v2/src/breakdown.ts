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
    color: chartColor(label, byTag),
    label,
    value: slices.get(label)! / 100,
  }));
  return { months, monthly, categories, cats };
}

// Names are the current owner-scoped category/tag keys. Avoid indexing into
// the filtered series: adding or removing a sibling must never recolor a key.
const fixedColors = new Map([
  ["category:пальне", "#e1a332"],
  ["category:паркування", "#b45c45"],
  ["category:сто", "#895cb9"],
  ["category:догляд", "#4468c5"],
  ["category:аксесуари", "#158264"],
  ["category:страхування", "#2987a2"],
  ["category:без категорії", "#738097"],
  ["tag:без тегів", "#738097"],
  ["tag:запчастини", "#158264"],
  ["tag:роботи", "#4468c5"],
]);

export function chartColor(label: string, byTag: boolean) {
  const name = label.trim().normalize("NFC").toLocaleLowerCase("uk-UA");
  const key = (byTag ? "tag:" : "category:") + name;
  const fixed = fixedColors.get(key);
  if (fixed) return fixed;
  let hash = 2166136261;
  for (const char of key)
    hash = Math.imul(hash ^ char.codePointAt(0)!, 16777619);
  const hue = (hash >>> 0) % 360;
  return `hsl(${hue}, ${54 + ((hash >>> 12) % 20)}%, ${(hue >= 50 && hue < 180 ? 33 : 44) + ((hash >>> 21) % 9)}%)`;
}
