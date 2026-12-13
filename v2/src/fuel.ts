import type { Expense } from "./types";
import { chartColor, inRange } from "./breakdown.ts";

// Chart swatches, not a specification of the operators' legal brand colors.
export const brands = [
  ["OKKO", "#75da42", "ОККО"],
  ["WOG", "#009345", "ВОГ"],
  ["UKRNAFTA", "#102958", "УКРНАФТА"],
  ["UPG", "#52b04c", "УПГ"],
  ["БРСМ-Нафта", "#e73e28", "БРСМ", "BRSM", "BRSMNAFTA"],
  ["AMIC", "#afd03d", "AMICENERGY", "АМІК"],
  ["Авантаж 7", "#2d2480", "AVANTAGE7", "АВАНТАЖ"],
  ["KLO", "#fdc02b", "КЛО"],
  ["SOCAR", "#475366", "СОКАР"],
  ["Parallel", "#00754a", "ПАРАЛЕЛЬ"],
  ["BVS", "#0e73f2", "БВС"],
  ["Chipo", "#f39a2b", "ЧІПО"],
] as const;
const normalize = (s: string) =>
  s
    .toUpperCase()
    .replace(/^(АЗС|АЗК)\s+/, "")
    .replace(/[\s._-]/g, "");
export function stationName(name: string) {
  const key = normalize(name.trim());
  return (
    brands.find(([label, , ...aliases]) =>
      [label, ...aliases].some((alias) => normalize(alias) === key),
    )?.[0] ?? name.trim()
  );
}
export function stationColor(label: string) {
  const name = stationName(label);
  return (
    brands.find((b) => b[0] === name)?.[1] ??
    chartColor("station:" + name, true)
  );
}

export function driving(
  items: Expense[],
  distance: number | null,
  from?: string,
  to?: string,
) {
  const exact = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
  const readings = items
    .filter(
      (x) =>
        x.odometer_km != null && exact(x.date) && inRange(x.date, from, to),
    )
    .sort(
      (a, b) => a.date.localeCompare(b.date) || a.odometer_km! - b.odometer_km!,
    );
  const start = readings[0],
    end = readings.at(-1);
  const fallback =
    !from && !to && readings.length < 2 && distance != null && distance > 0;
  const valid =
    readings.length >= 2 &&
    end!.date > start.date &&
    end!.odometer_km! > start.odometer_km! &&
    readings.every(
      (r, i) => !i || r.odometer_km! >= readings[i - 1].odometer_km!,
    );
  const km = valid
    ? end!.odometer_km! - start.odometer_km!
    : fallback
      ? distance
      : null;
  // Purchases after the opening reading through the closing reading. Include
  // all stations since the distance cannot be apportioned by station.
  const liters = items
    .filter(
      (x) =>
        x.kind === "fuel" &&
        x.status === "Підтверджено" &&
        (fallback ||
          (valid &&
            exact(x.date) &&
            x.date > start.date &&
            x.date <= end!.date)),
    )
    .reduce((sum, x) => sum + (x.liters ?? 0), 0);
  return {
    km,
    rate: km && liters ? (liters * 100) / km : null,
    fallback,
    start: valid ? start.date : null,
    end: valid ? end!.date : null,
  };
}
