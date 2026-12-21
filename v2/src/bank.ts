import { readCsv } from "./importRecords.ts";
import type { Expense } from "./types.ts";

export type Debit = {
  hidden?: boolean;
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
function category(s: string, mcc: string) {
  if (
    /^(5541|5542|5983)$/.test(mcc) ||
    /азс|окко|okko|укрнафта|ukrnafta|\bwog\b|socar|брсм|upg\b|палив|заправ/i.test(
      s,
    )
  )
    return "АЗС";
  if (
    /^(753[1458]|553[123]|5511|5521)$/.test(mcc) ||
    /авто(сервіс|запчас|ремонт|центр|шини|магазин)|шиномонт|(^|[\s.,])сто(\s|$)|\bbrs\b|брс(?:\s|$)|exist\.ua|автодок|запчаст|ремонт авто|auto parts|autoservice/i.test(
      s,
    )
  )
    return "Обслуговування";
  if (
    /^(7542|7523|4784|7549)$/.test(mcc) ||
    /паркув|паркінг|парковк|parking|автомий|мийка|автоцивіл|каско|евакуатор|carwash|платна дорога/i.test(
      s,
    )
  )
    return "Автомобіль";
  return "";
}
function debit(
  date: string,
  name: string,
  amount: string,
  mcc: string,
  explicit = false,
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
    category: category(clean, mcc),
  };
}
export function table(rows: string[][]) {
  const out: Debit[] = [];
  let col: number[] = [];
  for (const row of rows) {
    const find = (pattern: RegExp) =>
      row.findIndex((v) => pattern.test(v.trim()));
    const when = find(/^(дата|date)/i);
    if (when >= 0) {
      const spending = find(/^(дебет|витрат[аи]|списан|debit|сума списан)/i);
      const primary = find(/сума.*(карт|рахун|грн|uah)|account amount/i);
      col = [
        when,
        find(
          /^(опис|деталі|призначення|контрагент|мерчант|назва|description|merchant|операція)/i,
        ),
        spending >= 0
          ? spending
          : primary >= 0
            ? primary
            : find(/^(сума|amount)/i),
        find(/mcc|мсс/i),
        spending,
        find(/^(валюта (карт|рахун)|валюта$|currency)/i),
      ];
      continue;
    }
    if (!col.length) continue;
    const [d, n, a, m, sp, c] = col;
    if (c >= 0 && row[c] && !/^(uah|980|грн\.?|₴)$/i.test(row[c].trim()))
      continue;
    const item = debit(
      day(row[d] || ""),
      row[n],
      row[a] || "",
      row[m]?.trim() || "",
      sp >= 0,
    );
    if (item) out.push(item);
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
export function reconcile(rows: Debit[], docs: Expense[]) {
  const matched = new Map<string, Debit>();
  // Only mutual, unique matches. Never combine two charges based on the date alone.
  const possible = docs.map((doc) =>
    rows.filter((r) => {
      const amount =
        doc.paid != null &&
        Math.round(doc.paid * 100) === Math.round(r.paid * 100);
      const same = doc.date === r.date;
      const label = (doc.visit?.service || doc.station || doc.title || "")
        .toLowerCase()
        .split(/[\s.,-]+/)
        .some((t) => t.length >= 3 && r.name.toLowerCase().includes(t));
      return (
        (amount && same) ||
        (label && ((amount && !doc.date) || (same && doc.paid == null)))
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
    source: "Картка",
    paid: row.paid,
    version: 0,
    comments: [],
    tags: [],
    parts: [],
    odometer_km: null,
    liters: null,
    station: "",
    status: "Підтверджено",
    note: "Виписка",
  };
}

// Use the owner's words for unfamiliar merchants. Statement contents stay local.
export function selectDebits(
  rows: Debit[],
  text: string,
  period: { start: string; end: string; query: string },
) {
  const lower = text.toLowerCase();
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
        .some((w) => w.length >= 4 && lower.includes(w)) ||
      (custom.length > 2 && label.includes(custom));
    const outside =
      (period.start && r.date < period.start) ||
      (period.end && r.date > period.end);
    const excluded =
      only &&
      r.category !==
        (/сто|ремонт|сервіс/u.test(only) ? "Обслуговування" : "АЗС");
    return {
      ...r,
      hidden: Boolean(outside || excluded),
      category: r.category || (mentioned ? "За описом" : ""),
    };
  });
}
