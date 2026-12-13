import type { Expense } from "./types";

type Reading = Pick<Expense, "id" | "date" | "odometer_km">;
const exact = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date);
const dateFormat = new Intl.DateTimeFormat("uk-UA", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

export function odometerWarning(
  event: Reading,
  items: readonly Reading[],
  initial?: Reading,
): string {
  const { date, odometer_km: km } = event;
  if (km == null || !exact(date)) return "";
  const describe = (day: string, value: number) =>
    `${dateFormat.format(new Date(day + "T00:00:00Z"))} — ${value.toLocaleString("uk-UA")} км`;

  if (initial?.date === date && initial.odometer_km != null) {
    if (initial.odometer_km === km) return "";
  }

  // Rows can arrive in any order. Compare against the nearest conflicting day.
  let before: { date: string; km: number } | undefined;
  let after: { date: string; km: number } | undefined;
  for (const row of items) {
    const value = row.odometer_km;
    if (row.id === event.id || value == null || !exact(row.date)) continue;
    if (
      row.date <= date &&
      value > km &&
      (!before ||
        row.date > before.date ||
        (row.date === before.date && value > before.km))
    )
      before = { date: row.date, km: value };
    if (
      row.date > date &&
      value < km &&
      (!after ||
        row.date < after.date ||
        (row.date === after.date && value < after.km))
    )
      after = { date: row.date, km: value };
  }
  if (before)
    return `Пробіг менший за попередній показник. Запис за ${describe(before.date, before.km)}.`;
  if (after)
    return `Пробіг більший за пізніший показник. Запис за ${describe(after.date, after.km)}.`;
  if (
    initial?.date === date &&
    initial.odometer_km != null &&
    km < initial.odometer_km
  )
    return `Ви зменшуєте пробіг. Попередній показник за ${describe(date, initial.odometer_km)}.`;
  return "";
}
