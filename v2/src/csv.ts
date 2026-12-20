import type { Expense } from "./types.ts";

export const kinds: Record<Expense["kind"], string> = {
  expense: "Витрата",
  parts: "Придбання запчастин",
  visit: "Візит на СТО",
  fuel: "Заправка",
  mileage: "Пробіг",
};

function cell(value: string | number | null | undefined) {
  if (typeof value === "number") return String(value).replace(".", ",");
  const text = value ?? "";
  // Quoting alone does not prevent spreadsheet programs from running formulas.
  const prefix = /^(?:[\t\r\n]|[\s\p{Cf}]*[=+@\-＝＋＠－])/u.test(text)
    ? "'"
    : "";
  return '"' + prefix + text.replaceAll('"', '""') + '"';
}

export function csv(rows: Expense[]) {
  const headings = [
    "Дата",
    "Тип",
    "Назва",
    "Категорія",
    "Теги",
    "Джерело платежу",
    "Статус",
    "Сума, ₴",
    "Пробіг, км",
    "АЗС",
    "Літри",
    "СТО",
    "Опис візиту",
    "Роботи, ₴",
    "Запчастини, ₴",
    "Роботи (JSON)",
    "Запчастини (JSON)",
    "Коментарі",
    "Примітка",
    "Тип пального",
    "До знижки, ₴",
  ];
  const lines = rows.map((r) => {
    const v = r.visit;
    const parts = v?.parts ?? r.parts;
    return [
      r.date,
      kinds[r.kind],
      r.title,
      r.category,
      r.tags.join(" | "),
      r.source,
      r.status,
      r.paid,
      r.odometer_km ?? v?.odometer_km,
      r.station,
      r.liters,
      v?.service,
      v?.description,
      v?.labor_total_uah,
      v?.parts_total_uah,
      v?.labor.length ? JSON.stringify(v.labor) : "",
      parts.length ? JSON.stringify(parts) : "",
      [...new Set([...r.comments, ...(v?.comments ?? [])])].join("\n"),
      r.note,
      r.fuel_type,
      r.gross_uah,
    ];
  });
  return (
    "\uFEFF" +
    [headings, ...lines].map((line) => line.map(cell).join(";")).join("\r\n")
  );
}
