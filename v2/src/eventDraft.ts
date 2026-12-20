import type { Expense, Visit } from "./types";

export const eventKinds = {
  expense: "Витрата",
  fuel: "Заправка",
  mileage: "Пробіг",
  parts: "Придбання запчастин",
  visit: "Візит на СТО",
} satisfies Record<Expense["kind"], string>;

export function newPart() {
  return { name: "", quantity: "1", unit: "шт.", price: "", amount: "" };
}
const asText = (n?: number | null) =>
  n == null ? "" : String(n).replace(".", ",");
const localDate = () => {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 10);
};

export function startDraft(initial?: Expense) {
  const visit = initial?.visit;
  return {
    id: initial?.id ?? crypto.randomUUID(),
    kind: initial?.kind ?? "expense",
    date: initial?.date ?? localDate(),
    title: initial?.title ?? "",
    category: initial?.kind === "expense" ? initial.category : "",
    source: initial?.source ?? "",
    paid: asText(initial?.paid),
    tags: initial?.tags ?? [],
    comment: (initial?.comments ?? visit?.comments ?? []).join("\n"),
    station: initial?.station ?? "",
    fuel_type: initial?.fuel_type ?? "",
    gross_uah: asText(initial?.gross_uah),
    liters: asText(initial?.liters),
    odometer: asText(initial?.odometer_km ?? visit?.odometer_km),
    service: visit?.service ?? "",
    description: visit?.description ?? "",
    labor: (visit?.labor ?? []).map((row) => ({
      name: row.name,
      amount: asText(row.amount_uah),
    })),
    parts: (visit?.parts ?? initial?.parts ?? []).map((row) => ({
      name: row.name,
      quantity: asText(row.quantity),
      unit: row.unit ?? "",
      price: asText(row.unit_price_uah),
      amount: asText(row.amount_uah),
    })),
  };
}
export type Draft = ReturnType<typeof startDraft>;
export type Issues = Record<string, string>;

// Accept either decimal separator without converting invalid amounts to zero.
function numberFrom(raw: string, digits: number) {
  const value = raw.trim().replace(",", ".");
  if (
    !/^\d+(?:\.\d+)?$/.test(value) ||
    (value.split(".")[1]?.length ?? 0) > digits
  )
    return NaN;
  return Number(value);
}
const cents = (n: number) => Math.round(n * 100);
export function lineTotal(part: Draft["parts"][number]) {
  const unit = numberFrom(part.price, 2);
  const count = numberFrom(part.quantity, 3);
  if (!Number.isFinite(unit * count)) return "";
  return asText(
    Math.round((cents(unit) * Math.round(count * 1000)) / 1000) / 100,
  );
}

export function parseDraft(d: Draft, initial?: Expense) {
  const errors: Issues = {};
  const fuel = d.kind === "fuel";
  const visit = d.kind === "visit";
  const purchase = d.kind === "parts";
  const required = "Заповніть це поле";
  function stringField(key: string, raw: string, max = 500, optional = false) {
    const text = raw.trim();
    if (!text && !optional) errors[key] = required;
    else if (text.length > max) errors[key] = `До ${max} символів`;
    return text;
  }
  function numberField(
    key: string,
    raw: string,
    digits = 2,
    mandatory = false,
  ) {
    if (!raw.trim()) {
      if (mandatory) errors[key] = required;
      return null;
    }
    const n = numberFrom(raw, digits);
    if (!Number.isFinite(n))
      errors[key] =
        digits === 0
          ? "Введіть ціле число"
          : `Введіть число з точністю до ${digits} знаків після коми`;
    else if ((mandatory && n <= 0) || n < 0)
      errors[key] = "Введіть число більше нуля";
    else if (n >= (digits === 3 ? 1000000 : 1000000000))
      errors[key] = "Завелике значення";
    return n;
  }
  const date = d.date;
  // Preserve existing incomplete dates rather than assigning a day to them.
  if (!initial || date !== initial.date) {
    const parsed = new Date(date + "T00:00:00Z");
    if (
      !date ||
      !Number.isFinite(parsed.valueOf()) ||
      parsed.toISOString().slice(0, 10) !== date ||
      date.startsWith("0000")
    )
      errors.date = "Вкажіть коректну дату";
  }
  if (
    initial &&
    initial.kind !== d.kind &&
    (initial.kind === "fuel" ||
      initial.kind === "mileage" ||
      d.kind === "mileage")
  )
    errors.kind = "Тип запису не можна змінити";
  if (d.kind === "mileage") {
    const odometer_km = numberField("odometer", d.odometer, 0);
    if (odometer_km === null) errors.odometer = required;
    const event: Expense = {
      id: d.id,
      kind: d.kind,
      version: initial?.version ?? 0,
      date,
      odometer_km,
      title: "Пробіг",
      category: "",
      source: "",
      paid: null,
      liters: null,
      station: "",
      comments: [],
      tags: [],
      parts: [],
      note: "",
      status: "Підтверджено",
    };
    return { event, errors };
  }
  const category =
    d.kind === "expense"
      ? stringField("category", d.category)
      : fuel
        ? "Пальне"
        : "СТО";
  if (d.kind === "expense" && /^(пальне|сто)$/iu.test(category))
    errors.category = "Виберіть відповідний тип запису вище";
  const station = fuel ? stringField("station", d.station) : "";
  const service = visit ? stringField("service", d.service) : "";
  const title =
    stringField("title", d.title || station || service, 500, fuel || visit) ||
    station ||
    service;
  const paid = numberField("paid", d.paid, 2, true);
  const source = stringField("source", d.source);
  const fuel_type = fuel
    ? stringField("fuel_type", d.fuel_type, 100, true)
    : "";
  const gross_uah = fuel ? numberField("gross_uah", d.gross_uah) : null;
  if (gross_uah != null && paid != null && gross_uah < paid)
    errors.gross_uah = "Сума до знижки менша за сплачену";
  const liters = fuel ? numberField("liters", d.liters, 3, true) : null;
  const odometer = numberField("odometer", d.odometer, 0);
  const comments = d.comment
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (comments.length > 100 || comments.some((s) => s.length > 4000))
    errors.comment = "До 100 рядків по 4000 символів";
  const tags = [...new Set(d.tags.map((s) => s.trim()).filter(Boolean))];
  if (tags.length > 32 || tags.some((s) => s.length > 100))
    errors.tags = "До 32 тегів по 100 символів";
  const parts =
    visit || purchase
      ? d.parts.map((row, i) => ({
          name: stringField(`part-${i}-name`, row.name),
          quantity: numberField(`part-${i}-quantity`, row.quantity, 3, true)!,
          unit: stringField(`part-${i}-unit`, row.unit, 100),
          unit_price_uah: numberField(`part-${i}-price`, row.price),
          amount_uah: numberField(
            `part-${i}-amount`,
            row.amount || lineTotal(row),
          ),
        }))
      : [];
  let details: Visit | null = null;
  if (visit) {
    const labor = d.labor.map((row, i) => ({
      name: stringField(`labor-${i}-name`, row.name),
      amount_uah: numberField(`labor-${i}-amount`, row.amount),
    }));
    // Missing prices are not zeros. Preserve an existing invoice subtotal if
    // its unpriced breakdown has not changed, e.g. when editing a comment.
    type Line = { amount_uah: number | null };
    function subtotal(
      lines: Line[],
      previous?: Line[],
      original?: number | null,
    ) {
      const priced = lines.flatMap((x) =>
        x.amount_uah == null || !Number.isFinite(x.amount_uah)
          ? []
          : [x.amount_uah],
      );
      if (
        original != null &&
        (!lines.length || priced.length !== lines.length) &&
        previous?.length === lines.length &&
        previous.every((x, i) => x.amount_uah === lines[i].amount_uah)
      )
        return original;
      return priced.length
        ? priced.reduce((sum, n) => sum + cents(n), 0) / 100
        : null;
    }
    const old = initial?.visit;
    const laborTotal = subtotal(labor, old?.labor, old?.labor_total_uah);
    const partsTotal = subtotal(parts, old?.parts, old?.parts_total_uah);
    const accounted = cents(laborTotal ?? 0) + cents(partsTotal ?? 0);
    const complete =
      (laborTotal != null && partsTotal != null) ||
      (labor.length + parts.length > 0 &&
        [...labor, ...parts].every((x) => x.amount_uah != null));
    if (
      paid != null &&
      (accounted > cents(paid) ||
        (accounted > 0 && complete && cents(paid) !== accounted))
    ) {
      errors.paid = complete
        ? "Сума робіт і запчастин має дорівнювати сумі візиту"
        : "Вартість позицій перевищує суму візиту";
    }
    details = {
      expense_id: d.id,
      date,
      service,
      description: stringField("description", d.description, 10000, true),
      odometer_km: odometer,
      total_uah: paid!,
      labor_total_uah: laborTotal,
      parts_total_uah: partsTotal,
      parts,
      labor,
      comments,
    };
  }
  const event: Expense = {
    id: d.id,
    version: initial?.version ?? 0,
    status: initial?.status ?? "Підтверджено",
    note: initial?.note ?? "",
    kind: d.kind,
    title,
    date,
    category,
    paid,
    tags,
    source,
    comments,
    ...(fuel &&
    (fuel_type ||
      gross_uah != null ||
      initial?.fuel_type ||
      initial?.gross_uah != null)
      ? { fuel_type: fuel_type || null, gross_uah }
      : {}),
    station,
    liters,
    odometer_km: odometer,
    parts: purchase ? parts : [],
    visit: details,
  };
  return { event, errors };
}
