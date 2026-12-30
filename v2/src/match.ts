import type { Expense } from "./types";
export type Hint = { service?: string; order?: string };
function normalize(s: string) {
  return s
    .toLowerCase()
    .replace(/[^a-zа-яіїєґ0-9]/gu, "")
    .replace(/brs/g, "брс")
    .replace(/niko|ніко/g, "ніко")
    .replace(/захід|service|station|сервіс/g, "")
    .replace(/^сто/, "");
}
export function rank(
  items: Expense[],
  doc: Expense & { hint?: Hint },
  message: string,
  visit: boolean | null,
) {
  const text = normalize(message);
  // "перші два фото до останнього візиту" describes two distinct orders.
  const eventText = message
    .toLowerCase()
    .replace(
      /(?:перш|останн|найраніш|найпізніш|друг|трет)[а-яіїєґ]*\s+(?:\d+|два|дві|три|чотири|п.ять|шість|сім|вісім|фото|знім|сторін|скр[иі]н|зображ)|(?:first|last)\s+(?:\d+|two|three|photos?|images?)/gu,
      "",
    );
  const order = /перш|найраніш|first/u.test(eventText)
    ? "first"
    : /останн|найпізніш|last/u.test(eventText)
      ? "last"
      : undefined;
  const rows = items.filter((r) =>
    visit === null
      ? r.kind !== "mileage"
      : visit
        ? !!r.visit
        : r.kind === "fuel",
  );
  const name = (x: Expense) =>
    normalize(visit ? x.visit?.service || "" : x.station || "");
  const direct = rows
    .map(name)
    .filter((n) => n.length >= 3 && text.includes(n))
    .sort((a, b) => b.length - a.length)[0];
  const wanted = direct || normalize(doc.hint?.service || "") || name(doc);
  const matches = (n: string) =>
    !!wanted && n.length >= 3 && (n.includes(wanted) || wanted.includes(n));
  const dates = rows
    .filter((r) => matches(name(r)) && /^\d{4}-\d\d-\d\d$/.test(r.date))
    .map((r) => r.date)
    .sort();
  const target =
    order === "first" ? dates[0] : order === "last" ? dates.at(-1) : null;
  return rows
    .map((row) => {
      const reasons: string[] = [];
      let score = 0;
      if (matches(name(row))) {
        score += 3;
        reasons.push("назва");
        if (target && target === row.date) {
          score += 9;
          reasons.push(
            order === "first" ? "перший за датою" : "останній за датою",
          );
        }
      }
      if (doc.date && row.date === doc.date) {
        score += 4;
        reasons.push("дата");
      }
      if (doc.paid != null && row.paid === doc.paid) {
        score += 4;
        reasons.push("сума");
      }
      if (doc.odometer_km != null && doc.odometer_km === row.odometer_km) {
        score += 3;
        reasons.push("пробіг");
      }
      return { row, reasons, score };
    })
    .sort((a, b) => b.score - a.score || b.row.date.localeCompare(a.row.date));
}

// Use model-extracted evidence locally. Never send the journal to the model.
export type PhotoPlan = Expense & {
  action?: string;
  fields?: string[];
  target?: string;
  receipt_total?: number | null;
  clarification?: string;
  scope?: string;
  pages?: number[];
  provider?: string;
};
export function photoMatches(items: Expense[], doc: PhotoPlan) {
  const candidates = rank(
    items,
    doc,
    doc.scope || "",
    doc.kind === "fuel"
      ? false
      : doc.kind === "visit" && !doc.fields?.includes("parts")
        ? true
        : null,
  );
  return candidates
    .filter(
      ({ row }) =>
        doc.kind !== "visit" ||
        ["parts", "visit", "expense"].includes(row.kind),
    )
    .map(({ row, score, reasons }) => {
      const add = (label: string, weight: number) => {
        reasons.push(label);
        score += weight;
      };
      if (
        doc.target &&
        normalize(row.title) &&
        normalize(row.title) === normalize(doc.target)
      )
        add("точна назва", 15);
      if (row.kind === "fuel" && doc.kind === "fuel") {
        if (doc.liters && row.liters === doc.liters) add("літри", 5);
        if (
          row.paid != null &&
          row.paid !== doc.paid &&
          row.paid === doc.receipt_total
        )
          add("чек", 4);
        else if (
          row.paid != null &&
          row.paid !== doc.paid &&
          row.paid === doc.gross_uah
        )
          add("до знижки", 3);
      }
      return { row, score, reasons };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);
}
export function suggested(rows: ReturnType<typeof photoMatches>) {
  const first = rows[0];
  if (!first || first.score === rows[1]?.score) return;
  if (
    first.reasons.includes("точна назва") ||
    (first.score >= 7 &&
      first.reasons.length >= 2 &&
      (first.reasons.includes("дата") ||
        first.reasons.includes("літри") ||
        first.score >= 12))
  )
    return first.row;
}
