import type { Vehicle } from "./types";

// Only reference journal entries. The original images stay in event_files.
export function documentIndex(car: Vehicle) {
  const rows = car.ledger.items
    .filter((item) => (item.photoCount ?? 0) > 0)
    .sort((a, b) => b.date.localeCompare(a.date));
  return {
    rows: rows.map((r) => ({ r, cells: [] })),
    total: rows.reduce((n, item) => n + (item.photoCount ?? 0), 0),
    missing: car.ledger.items.some((item) => item.photoCount == null),
  };
}
