import { readCsv } from "./importRecords.ts";
import type { Expense } from "./types.ts";

export type Debit = {
  mcc?: string;
  transfer?: boolean;
  reason?: string;
  hidden?: boolean;
  bank?: string;
  time?: string;
  suggested?: boolean;
  date: string;
  paid: number;
  name: string;
  category: string;
  id: string;
};
const dateRE = /\b(?:\d{2}[./-]\d{2}[./-]\d{4}|\d{4}-\d\d-\d\d)\b/;
function day(value: string) {
  const raw = value.match(dateRE)?.[0];
  if (!raw) return "";
  const iso = raw[4] === "-" ? raw : raw.split(/[./-]/).reverse().join("-");
  const d = new Date(iso + "T00:00:00Z");
  return Number.isFinite(+d) && d.toISOString().startsWith(iso) ? iso : "";
}
function category(s: string, mcc: string, group: string) {
  if (
    /^азс$/iu.test(group) ||
    /^(5541|5542|5983)$/.test(mcc) ||
    /азс|окко|okko|укрнафта|ukrnafta|\bwog\b|socar|брсм|upg\b|палив|заправ/i.test(
      s,
    )
  )
    return "АЗС";
  if (
    /^(753[1458]|553[123]|5511|5521)$/.test(mcc) ||
    /авто(сервіс|запчас|ремонт|центр|шини|магазин)|шиномонт|(^|[\s.,])сто(\s|$)|\bbrs\b|брс(?:\s|$)|exist\.ua|автодок|запчаст|ремонт авто|auto parts|autoservice|stantsiia tekh obsl/i.test(
      s,
    )
  )
    return "Обслуговування";
  if (
    /^(7542|7523|4784|7549)$/.test(mcc) ||
    /паркув|паркінг|парковк|parking|автомий|мийка|автоцивіл|каско|евакуатор|carwash|luxwash|паркомайдан|паркомат|parkovka|платна дорога/i.test(
      s,
    )
  )
    return "Автомобіль";
  return /^авто$/iu.test(group) ? "Автомобіль" : "";
}
function debit(
  date: string,
  name: string,
  amount: string,
  mcc: string,
  explicit = false,
  group = "",
) {
  const n = amount
    .replace(/UAH|грн\.?|₴|\s/gi, "")
    .replace(/[−–]/g, "-")
    .replace(",", ".");
  if (
    !date ||
    !name ||
    !/^[-+]?\d+(\.\d{1,2})?$/.test(n) ||
    (!explicit && +n >= 0) ||
    !+n ||
    Math.abs(+n) >= 1e9
  )
    return;
  const clean = name
    .replace(/UA\d{27}|(?:\d[ -]?){13,19}/gi, "…")
    .trim()
    .slice(0, 120);
  return {
    id: crypto.randomUUID(),
    date,
    name: clean,
    paid: Math.abs(+n),
    category: category(clean, mcc, group),
  };
}
export function table(rows: string[][]) {
  const out: Debit[] = [];
  let col: number[] = [];
  let bank = "";
  for (const row of rows) {
    const find = (pattern: RegExp) =>
      row.findIndex((v) => pattern.test(v.trim()));
    const when = find(/^(дата|date)/i);
    if (when >= 0) {
      const spending = find(/^(дебет|витрат[аи]|списан|debit|сума списан)/i);
      const primary = find(/сума.*(карт|рахун|грн|uah)|account amount/i);
      const amount =
        spending >= 0
          ? spending
          : primary >= 0
            ? primary
            : find(/^(сума|amount)/i);
      if (amount < 0) continue;
      const mcc = find(/mcc|мсс/i);
      const group = find(/^категорія$|^category$/i);
      bank =
        group >= 0 && find(/^картка$/i) >= 0
          ? "ПриватБанк"
          : mcc >= 0 && find(/кешбек/i) >= 0
            ? "monobank"
            : "";
      // A card amount explicitly in UAH is already converted. The operation
      // currency in the mono export refers to the next column.
      const currency = find(/^(валюта (карт|рахун)|account currency)/i);
      col = [
        when,
        find(
          /^(опис|деталі|призначення|контрагент|мерчант|назва|description|merchant|операція)/i,
        ),
        amount,
        mcc,
        spending,
        currency >= 0
          ? currency
          : /грн|uah|₴/i.test(row[amount])
            ? -1
            : find(/^(валюта$|currency$)/i),
        group,
      ];
      continue;
    }
    if (!col.length) continue;
    const [d, n, a, m, sp, c, g] = col;
    if (c >= 0 && row[c] && !/^(uah|980|грн\.?|₴)$/i.test(row[c].trim()))
      continue;
    const item = debit(
      day(row[d] || ""),
      row[n],
      row[a] || "",
      row[m]?.trim() || "",
      sp >= 0,
      row[g]?.trim() || "",
    );
    if (item)
      out.push({
        ...item,
        bank,
        mcc: row[m]?.trim(),
        transfer:
          /переказ|платежі за реквізитами/i.test(row[g] || "") ||
          /^(4829|6012|653[0-9])$/.test(row[m] || ""),
        time: row[d]?.match(/\b\d{2}:\d{2}(?::\d{2})?\b/)?.[0],
        suggested:
          !!item.category && !category(item.name, row[m]?.trim() || "", ""),
      });
  }
  return out;
}
export function csvDebits(text: string) {
  const rows: string[][] = [];
  const header = text.split(/\r?\n/).find((l) => /дата|date/i.test(l)) || "";
  readCsv(
    text.replace(/^\uFEFF/, ""),
    (_, r) => rows.push(r),
    header.includes(";") ? ";" : header.includes("\t") ? "\t" : ",",
  );
  return table(rows);
}
export function pdfDebits(lines: string[]) {
  const out: Debit[] = [];
  for (const line of lines) {
    const date = day(line);
    if (!date) continue;
    const match = /[−–-]\s*\d+(?:[ \u00a0]\d{3})*[,.]\d{2}(?!\d)/.exec(line);
    if (!match || /USD|EUR|[$€]/i.test(line)) continue;
    const name = line
      .slice(0, match.index)
      .replace(dateRE, "")
      .replace(/\d\d:\d\d(:\d\d)?/, "")
      .trim();
    const item = debit(
      date,
      name,
      match[0],
      name.match(/\b\d{4}\b/)?.[0] || "",
    );
    if (item) out.push(item);
  }
  return out;
}
type DocumentAmount = Pick<Expense, "paid" | "kind"> & {
  receipt_total?: number | null;
};
// The bank sees the full receipt. The vehicle journal tracks only the fuel line.
export function charge(d: DocumentAmount) {
  const full = d.receipt_total;
  return d.kind === "fuel" &&
    full != null &&
    Number.isFinite(full) &&
    full > 0 &&
    (d.paid == null || full >= d.paid)
    ? full
    : d.paid;
}
export function expenseAmount(d: DocumentAmount, bankPaid: number) {
  return d.kind === "fuel" && charge(d) !== d.paid ? d.paid : bankPaid;
}
export function documentWarning(
  message: string | undefined,
  hasStatement: boolean,
) {
  if (!hasStatement || !message) return message;
  return message
    .split(/(?<=[.!?])\s+/u)
    .filter(
      (s) =>
        !(
          /виписк/iu.test(s) &&
          /немає|не надан|не бачу|відсутн|не додан|не прикріп|не передан/iu.test(
            s,
          )
        ),
    )
    .join(" ");
}
export function reconcile(rows: Debit[], docs: Expense[]) {
  const matched = new Map<string, Debit>();
  // Only mutual, unique matches. Never combine two charges based on the date alone.
  const possible = docs.map((doc) =>
    rows.filter((r) => {
      const total = charge(doc);
      const amount =
        total != null && Math.round(total * 100) === Math.round(r.paid * 100);
      const same = doc.date === r.date;
      const label = (doc.visit?.service || doc.station || doc.title || "")
        .toLowerCase()
        .split(/[\s.,-]+/)
        .some((t) => t.length >= 3 && r.name.toLowerCase().includes(t));
      return (
        (amount && same) ||
        (label && ((amount && !doc.date) || (same && total == null)))
      );
    }),
  );
  possible.forEach((list, i) => {
    if (
      list.length === 1 &&
      possible.filter((l) => l.includes(list[0])).length === 1
    )
      matched.set(docs[i].id, list[0]);
  });
  return matched;
}
export function seedDebit(row: Debit): Expense {
  return {
    id: row.id,
    kind: "expense",
    date: row.date,
    title: row.name,
    category: row.category,
    source: row.bank || "Картка",
    paid: row.paid,
    version: 0,
    comments: [],
    tags: [],
    parts: [],
    odometer_km: null,
    liters: null,
    station: "",
    status: "Підтверджено",
    note: ["Виписка", row.bank, row.time].filter(Boolean).join(" · "),
  };
}

// Use the owner's words for unfamiliar merchants. Statement contents stay local.
export function selectDebits(
  rows: Debit[],
  text: string,
  period: { start: string; end: string; query: string },
) {
  const lower = text.toLowerCase();
  const words = new Set(lower.split(/[^\p{L}\d]+/u));
  const only =
    /(?:лише|тільки)\s+(заправ|азс|пальн|палив|сто|ремонт|сервіс)/u.exec(
      lower,
    )?.[1];
  const custom = period.query.toLowerCase().trim();
  return rows.map((r) => {
    const label = r.name.toLowerCase();
    const mentioned =
      label
        .split(/[^\p{L}\d]+/u)
        .some(
          (w) =>
            w.length >= 4 &&
            words.has(w) &&
            !/^(авто|витрати|послуги|оплата|автомобіль|картки|платіж|переказ|отримувач|покупка|автоплатіж|операція|гривень|через|інші|товари|місто|україна|банку|рахунок)$/u.test(
              w,
            ),
        ) ||
      (custom.length > 2 &&
        !/^(авто|автомобіль|витрати)$/u.test(custom) &&
        label.includes(custom));
    const outside =
      (period.start && r.date < period.start) ||
      (period.end && r.date > period.end);
    const excluded =
      only &&
      (/сто|ремонт|сервіс/u.test(only)
        ? !["Обслуговування", "Шини", "Запчастини"].includes(r.category)
        : r.category !== "АЗС");
    return {
      ...r,
      hidden: Boolean(outside || excluded),
      category: r.category || (mentioned ? "За описом" : ""),
    };
  });
}

// Keep the largest multiplicity for identical rows in overlapping exports.
// Two equal purchases in one file are still two transactions.
export function mergeDebits(current: Debit[], incoming: Debit[]) {
  const key = (r: Debit) =>
    JSON.stringify([r.bank, r.date, r.time, r.paid, r.name]);
  const counts = new Map<string, number>();
  for (const r of current) counts.set(key(r), (counts.get(key(r)) || 0) + 1);
  const merged = [...current];
  for (const r of incoming) {
    const k = key(r),
      left = counts.get(k) || 0;
    if (left) counts.set(k, left - 1);
    else merged.push(r);
  }
  return merged.sort((a, b) =>
    (b.date + (b.time || "")).localeCompare(a.date + (a.time || "")),
  );
}

export function duplicateCheck(rows: Debit[], ledger: Expense[]) {
  const key = (v: { date: string; paid: number | null }) =>
    v.date + "|" + Math.round((v.paid ?? 0) * 100);
  const seen = new Set(ledger.map(key)),
    repeats = new Set<string>();
  for (const r of rows) {
    const k = key(r);
    if (seen.has(k)) repeats.add(k);
    seen.add(k);
  }
  const fuelDays = new Set(
    ledger
      .filter((x) => x.kind === "fuel" || x.category === "АЗС")
      .map((x) => x.date),
  );
  return (r: Debit) =>
    repeats.has(key(r)) || (r.category === "АЗС" && fuelDays.has(r.date));
}

// Search locally across statement fields, independent of token order.
export function paymentSearch(input: string) {
  const normalize = (s: string) =>
    s
      .toLowerCase()
      .replace(/(\d),(\d)/g, "$1.$2")
      .replace(/(\d)[ \u00a0\u202f](?=\d{3}(?:\.|$))/g, "$1");
  const tokens = normalize(input.trim()).split(/\s+/).filter(Boolean);
  return (r: Debit) => {
    if (!tokens.length) return true;
    const fields = [
      r.name,
      r.bank,
      r.category,
      r.date,
      r.date.split("-").reverse().join("."),
      r.paid.toFixed(2),
      r.time,
    ].map((s) => normalize(s || ""));
    return tokens.every((token) =>
      fields.some((field) => field.includes(token)),
    );
  };
}

// An itemized act can suggest a payment for manual review. Its total alone
// never proves that money changed hands.
export function visitReview(doc: Expense, payment?: Debit) {
  const visit = doc.visit;
  if (doc.kind !== "visit" || !visit) return;
  const labor = visit.labor ?? [];
  const parts = visit.parts ?? [];
  const cents = (n: number) => Math.round(n * 100);
  const subtotal = (
    lines: { amount_uah: number | null }[],
    fallback?: number | null,
  ) => {
    if (!lines.length) return fallback ?? null;
    if (
      lines.some((l) => l.amount_uah == null || !Number.isFinite(l.amount_uah))
    )
      return null;
    return lines.reduce((n, line) => n + cents(line.amount_uah!), 0) / 100;
  };
  const work = subtotal(labor, visit.labor_total_uah);
  const materials = subtotal(parts, visit.parts_total_uah);
  const total =
    (work == null && materials == null) ||
    (labor.length && work == null) ||
    (parts.length && materials == null)
      ? null
      : (cents(work ?? 0) + cents(materials ?? 0)) / 100;
  const difference = (amount?: number | null) =>
    total == null || amount == null
      ? null
      : (cents(amount) - cents(total)) / 100;
  const paidDifference = difference(doc.paid);
  const bankDifference = difference(payment?.paid);
  const dateConflict = !!(payment && doc.date && payment.date !== doc.date);
  const amountConflict = !!(
    payment &&
    doc.paid != null &&
    cents(payment.paid) !== cents(doc.paid)
  );
  const notes = [
    ...new Set([...(doc.comments ?? []), ...(visit.comments ?? [])]),
  ].filter(Boolean);
  const conflict = !!(
    paidDifference ||
    bankDifference ||
    dateConflict ||
    amountConflict
  );
  const incomplete =
    !doc.date || doc.paid == null || doc.paid <= 0 || total == null;
  return {
    labor,
    parts,
    work,
    materials,
    total,
    notes,
    paidDifference,
    bankDifference,
    dateConflict,
    amountConflict,
    conflict,
    incomplete,
  };
}
