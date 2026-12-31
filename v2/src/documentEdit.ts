import { expenseAmount } from "./bank.ts";
import type { Expense } from "./types.ts";
import { startDraft, lineTotal } from "./eventDraft.ts";
const normalize = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\d]+/gu, " ")
    .trim();
export function editingDocument(
  text: string,
  files: boolean,
  imageCount: number,
) {
  if (imageCount > 0) return false;
  const s = normalize(text);
  // A bank import needs no target. Only an explicit single-record edit opens the picker.
  if (files)
    return (
      /(?:виправ|змін|редаг|онов|звір|доповн|заповн|уточн|перерах)\S*.{0,65}?(?:запис(?:у|і|ом|а)?|візит(?:у|і|ом|а)?)(?: |$)/u.test(
        s,
      ) &&
      !/(?:всі|усі|кожн|з нуля|перше наповнення|без змін|лише прикріп|тільки прикріп)/u.test(
        s,
      )
    );
  return (
    /редаг|виправ|змін|уточн|перерах|звір|заповн|онов|доповн|розпиш|скориг|розбий|додай.*(?:запису|візиту)/u.test(
      s,
    ) &&
    /фото|документ|вкладен|прикріп|зображен|скрин|скрін|чек|накладн|позиці|виписк|акт[ауі ]/u.test(
      s,
    ) &&
    !/лише прикріп|тільки прикріп|без змін/u.test(s)
  );
}
export function matchTitles(
  rows: Expense[],
  names: Map<string, string>,
  query: string,
) {
  const s = " " + normalize(query) + " ";
  return rows
    .filter((r) => r.kind !== "mileage")
    .map((r) => {
      const title = names.get(r.id) || r.title;
      const label = normalize(title);
      const exact = label.length >= 4 && s.includes(" " + label + " ");
      const score = exact
        ? 10000 + label.length
        : label
            .split(" ")
            .filter((w) => w.length > 2 && s.includes(" " + w + " ")).length;
      return { ...r, title, score };
    })
    .sort((a, b) => b.score - a.score || b.date.localeCompare(a.date));
}
export function editPrompt(text: string, record: Expense) {
  const parts =
    record.kind === "parts" ||
    record.kind === "visit" ||
    /запчаст|кількіст|позиці/i.test(text);
  return (
    (parts
      ? "Це один акт СТО з переліком запчастин. Формат visit, навіть для скриншота товарів. Збери всі сторінки в одну групу. Для кожної запчастини заповни visit.parts: назву, кількість, одиницю, ціну за одиницю і суму рядка після знижки. Роботи окремо. Не дублюй підсумки. "
      : "Один документ. Розпізнай усі наявні поля. ") +
    "Редагування існуючого запису. Не вигадуй відсутні значення. " +
    text.slice(0, 600)
  );
}
type Part = Expense["parts"][number];
const cents = (v: number) => Math.round(v * 100);
const num = (v: number) => String(v).replace(".", ",");
function complete(p: Part) {
  const q = p.quantity > 0 ? p.quantity : null;
  let price = p.unit_price_uah,
    amount = p.amount_uah;
  if (q && price == null && amount != null)
    price = Math.round(cents(amount) / q) / 100;
  if (q && amount == null && price != null)
    amount = Math.round((cents(price) * Math.round(q * 1000)) / 1000) / 100;
  return {
    ...p,
    quantity: q ?? 0,
    unit: p.unit || "шт.",
    unit_price_uah: price,
    amount_uah: amount,
  };
}
export function propose(
  original: Expense,
  docs: Expense[],
  text: string,
  payment?: { paid: number; bank?: string; date: string },
  fields?: string[],
) {
  const d = startDraft(original),
    warnings: string[] = [];
  const scoped = text.toLowerCase().replace(original.title.toLowerCase(), "");
  const detailsOnly =
    !fields &&
    /коментар|рекомендаці|пробіг|одометр|дат[ауиі]|назв/.test(scoped) &&
    !/сум|цін|варт|кільк|запчаст|позиці|робот|послуг|спла|платіж|повністю/.test(
      scoped,
    );
  const sources = detailsOnly ? [] : docs;
  const parts =
    fields && !fields.includes("parts")
      ? []
      : sources
          .flatMap((doc) => doc.visit?.parts ?? doc.parts ?? [])
          .map(complete);
  const labor =
    fields && !fields.includes("labor")
      ? []
      : sources.flatMap((doc) => doc.visit?.labor ?? []);
  const doc = docs[0];
  if (parts.length) {
    if (d.kind === "expense") d.kind = "parts";
    if (d.kind === "parts" || d.kind === "visit") {
      const prev = d.parts;
      d.parts = parts.map((p) => ({
        name: p.name,
        quantity: p.quantity ? num(p.quantity) : "",
        unit: p.unit,
        price: p.unit_price_uah == null ? "" : num(p.unit_price_uah),
        amount: p.amount_uah == null ? "" : num(p.amount_uah),
      }));
      if (prev.length)
        warnings.push(
          "Перелік запчастин з документа замінить попередній (" +
            prev.length +
            "). Перевірте всі позиції.",
        );
      if (d.parts.some((p) => !p.quantity || !p.price || !p.amount))
        warnings.push(
          "Деякі дані відсутні. Звірте кількість, ціни й суми з фото.",
        );
      if (
        d.parts.some(
          (p) => p.amount && lineTotal(p) && p.amount !== lineTotal(p),
        )
      )
        warnings.push(
          "Ціна × кількість відрізняється від суми рядка. Перевірте знижки.",
        );
    }
  }
  if (
    d.kind === "visit" &&
    labor.length &&
    (fields || !d.labor.length || /робот|послуг|акт|все|повністю/i.test(text))
  )
    d.labor = labor.map((r) => ({
      name: r.name,
      amount: r.amount_uah == null ? "" : num(r.amount_uah),
    }));
  const rows = [...d.parts, ...d.labor];
  const completeRows =
    rows.length &&
    rows.every((r) => r.amount !== "") &&
    !(original.visit?.labor_total_uah && !d.labor.length) &&
    !(original.visit?.parts_total_uah && !d.parts.length);
  const sum = completeRows
    ? rows.reduce((s, r) => s + cents(Number(r.amount.replace(",", "."))), 0) /
      100
    : null;
  const invoice = docs.length === 1 ? doc?.paid : null;
  const total =
    payment && docs.length === 1
      ? expenseAmount(doc, payment.paid)
      : (payment?.paid ??
        (parts.length || labor.length ? (sum ?? invoice) : invoice));
  if (!detailsOnly && total != null && (!fields || fields.includes("paid")))
    d.paid = num(total);
  if (
    sum != null &&
    [invoice, payment?.paid].some((v) => v != null && cents(v) !== cents(sum))
  )
    warnings.push(
      "Сума позицій " +
        num(sum) +
        " ₴. Підсумок документа або банку відрізняється. Звірте суми перед підтвердженням.",
    );
  if (!detailsOnly && doc && d.kind === "fuel") {
    if ((!fields || fields.includes("liters")) && doc.liters != null)
      d.liters = num(doc.liters);
    if ((!fields || fields.includes("station")) && doc.station)
      d.station = doc.station;
    if ((!fields || fields.includes("fuel_type")) && doc.fuel_type)
      d.fuel_type = doc.fuel_type;
    if ((!fields || fields.includes("gross_uah")) && doc.gross_uah != null)
      d.gross_uah = num(doc.gross_uah);
  }
  if (fields?.includes("category") && doc?.category && d.kind === "expense")
    d.category = doc.category;
  if (fields?.includes("service") && doc?.visit?.service && d.kind === "visit")
    d.service = doc.visit.service;
  if (
    fields?.includes("description") &&
    doc?.visit?.description &&
    d.kind === "visit"
  )
    d.description = doc.visit.description;
  if ((fields?.includes("title") ?? /назв/.test(scoped)) && doc?.title)
    d.title = doc.title;
  if (
    (fields?.includes("date") ?? /дат[ауиі]|число/i.test(text)) &&
    (payment?.date || doc?.date)
  )
    d.date = payment?.date || doc.date;
  if (
    (fields?.includes("odometer_km") ?? /пробіг|одометр/i.test(text)) &&
    doc?.odometer_km != null
  )
    d.odometer = num(doc.odometer_km);
  if (fields?.includes("comments") ?? /коментар|рекомендаці/i.test(text))
    d.comment = [
      ...new Set([
        ...original.comments,
        ...docs.flatMap((x) => x.comments || []),
      ]),
    ].join("\n");
  if (payment?.bank && /банк|джерел|оплат/i.test(text)) d.source = payment.bank;
  if (
    !detailsOnly &&
    (!fields || fields.includes("parts")) &&
    !parts.length &&
    (d.parts.length || /запчаст|позиці/i.test(text)) &&
    docs.length
  )
    warnings.push(
      "Не вдалося прочитати перелік запчастин. Попередні позиції залишено.",
    );
  return { draft: d, warnings };
}
