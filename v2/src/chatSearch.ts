import type { Expense } from "./types";
export type Hint = {
  provider?: "codex" | "local";
  intent?: Plan["action"];
  category?: Plan["category"];
  order?: Plan["order"];
  comment?: string;
  months?: number | null;
  start?: string;
  end?: string;
  query?: string;
  old?: string;
  new?: string;
};
const norm = (s: string) => s.toLocaleLowerCase("uk").replace(/[’'ʼ]/gu, "");
const words = (s: string) => norm(s).match(/\p{L}{3,}/gu) ?? [];
const stem = (w: string) =>
  w.length >= 5 ? w.replace(/(ами|ові|ів|ою|ах|[ауиіеоюя])$/u, "") : w;
export function money(s: string) {
  const v = s
    .trim()
    .replace(/[ \u00a0\u202f]/g, "")
    .replace(",", ".");
  if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(v) || Number(v) <= 0) return;
  return Number(v);
}
export function intent(text: string, h: Hint = {}) {
  const matches = Array.from(
    text.matchAll(
      /\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?/gu,
    ),
  );
  const numbers = matches.map((m) => money(m[0]));
  const cue = matches.map((m) =>
    /(?:^|\s)(?:на|до|має бути|буде|постав|сума має бути|заміни|зроби|нова сума|→|->)\s*[:—-]?\s*$/iu.test(
      text.slice(0, m.index),
    ),
  );
  const last = matches.length - 1;
  const hinted =
    typeof h.new === "string" &&
    h.new.trim() === matches[last]?.[0] &&
    /зміни|виправ|кориг|заміни|постав|нов[ау]|має бути/iu.test(text);
  const target =
    last >= 0 &&
    (cue[last] || (hinted && last > 0)) &&
    (last > 0 ||
      /змін|виправ|кориг|заміни|постав|зроби|нов[ау]|має бути|→|->/iu.test(
        text,
      )) &&
    !/^\s*(?:%|\d|[.,]\d)/.test(
      text.slice(matches[last].index! + matches[last][0].length),
    ) &&
    !/не\s+(?:змін|виправ|міня)/iu.test(text);
  const rest = numbers.slice(0, target ? -1 : undefined);
  const old =
    rest.find((n) => typeof h.old === "string" && money(h.old) === n) ??
    rest[0];
  const query =
    typeof h.query === "string" && norm(text).includes(norm(h.query))
      ? h.query
      : "";
  return {
    old,
    next: target ? numbers[last] : undefined,
    terms: words(text).map(stem),
    focus: words(query).map(stem),
  };
}
export function rank(
  rows: Expense[],
  names: Map<string, string>,
  search: ReturnType<typeof intent>,
) {
  return rows
    .flatMap((row) => {
      if (row.kind === "mileage") return [];
      const title = names.get(row.id) ?? row.title;
      const hay = words(
        [
          title,
          ...row.tags,
          row.category,
          row.station,
          row.visit?.service,
        ].join(" "),
      ).map(stem);
      const hits = [...new Set(search.terms)].filter((w) => hay.includes(w));
      const delta =
        search.old && row.paid != null
          ? Math.abs(row.paid - search.old) / search.old
          : Infinity;
      if (!hits.length && delta > 0.2) return [];
      const score =
        hits.reduce((s, w) => s + (search.focus.includes(w) ? 6 : 3), 0) +
        Math.max(0, 4 - delta * 16);
      return [{ row: { ...row, title }, score }];
    })
    .sort((a, b) => b.score - a.score || b.row.date.localeCompare(a.row.date))
    .map((x) => x.row);
}

// The assistant can propose a filter. Only the signed-in client reads the actual rows.
export type Plan = {
  action: "total" | "find" | "amount" | "comment";
  category: "all" | "visits" | "maintenance" | "fuel";
  start: string;
  end: string;
  order: "all" | "latest" | "first";
  comment: string;
  query: string;
};
const iso = (d: Date) =>
  [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
function monthStart(today: Date, n: number) {
  const d = new Date(today.getFullYear(), today.getMonth() - n, 1);
  d.setDate(
    Math.min(
      today.getDate(),
      new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(),
    ),
  );
  return iso(d);
}
export function plan(text: string, h?: Hint, today = new Date()): Plan {
  const ai = h?.provider === "codex" ? h : undefined;
  const s = norm(text);
  const add =
    /(?:дода\S*|допиш\S*|залиш\S*|напиш\S*)\s+(?:до\s+[^.]+?\s+)?(?:коментар|примітк\S*)\s*(?:про\s+|[:—-]\s*)?(.+)/iu.exec(
      text,
    );
  const total = /скільки|загальн\S* сум|підсум|порахуй|витрати за/u.test(s);
  const action =
    total || ai?.intent === "total"
      ? "total"
      : add || ai?.intent === "comment"
        ? "comment"
        : intent(text, h).next
          ? "amount"
          : "find";
  const maintenance = /обслугов|сервіс|ремонт|\bmaintenance\b/u.test(s);
  const visits = /візит/u.test(s),
    fuel = /заправ|пальн|палива/u.test(s);
  const category =
    action === "amount"
      ? "all"
      : visits
        ? "visits"
        : action === "total" && maintenance
          ? "maintenance"
          : action === "total" && fuel
            ? "fuel"
            : action === "total" &&
                ai?.category &&
                ["visits", "maintenance", "fuel"].includes(ai.category)
              ? ai.category
              : "all";
  const span = /останні\S*\s+(\d+|три|два|один|шість)\s+місяц/u.exec(s)?.[1];
  const months = span
    ? (({ три: 3, два: 2, один: 1, шість: 6 } as Record<string, number>)[
        span
      ] ?? Number(span))
    : ai?.months;
  const date = (v?: string) => (v && /^\d{4}-\d\d-\d\d$/.test(v) ? v : "");
  const relative =
    months && Number.isInteger(months) && months > 0 && months <= 120;
  const start = relative ? monthStart(today, months) : date(ai?.start);
  const end = relative ? iso(today) : date(ai?.end);
  const order =
    action === "total"
      ? "all"
      : /останн\S*\s+візит/u.test(s)
        ? "latest"
        : /перш\S*\s+візит/u.test(s)
          ? "first"
          : ai?.order === "latest" || ai?.order === "first"
            ? ai.order
            : "all";
  let query = typeof ai?.query === "string" ? ai.query.trim() : "";
  if (!query) {
    const workshop =
      /(?:візит\S*|сто)\s+(?:(?:на|у|в|до)\s+)?([a-zа-яіїєґ-]{3,})/iu.exec(
        text,
      );
    const topic =
      /(?:ремонт\S*|пов.язан\S* з|про)\s+(?:ремонт\S*\s+)?([a-zа-яіїєґ-]{3,})/iu.exec(
        text,
      );
    if (
      workshop &&
      !/^(?:останн|перш|про|для|коментар|обслугов|за|під час)/iu.test(
        workshop[1],
      )
    )
      query = workshop[1];
    else if (topic && action === "find") query = topic[1];
    else if (!ai && action === "find" && !visits)
      query = words(text)
        .filter(
          (w) =>
            !/^(знайд|покаж|всі|усі|запис|витрат|пов.язан|шука|про|будь|ласка|мій|мої)/u.test(
              w,
            ),
        )
        .join(" ");
  }
  if (
    !query &&
    action === "total" &&
    !ai &&
    category === "all" &&
    !/загал|всього|все/u.test(s)
  )
    query = "__unknown__";
  const comment =
    action === "comment"
      ? (typeof ai?.comment === "string" && ai.comment.trim()) ||
        add?.[1]?.trim() ||
        ""
      : "";
  return { action, category, order, query, start, end, comment };
}
const tokens = (s: string) =>
  words(
    s
      .replace(/брс/giu, "brs")
      .replace(/окко/giu, "okko")
      .replace(/ніко/giu, "niko"),
  ).map(stem);
export function evaluate(rows: Expense[], p: Plan) {
  const terms = tokens(p.query).filter(
    (w) => !["ремонт", "сто", "візит", "витрат", "обслуговування"].includes(w),
  );
  const matches = rows.filter((r) => {
    if (r.kind === "mileage") return false;
    if (p.category === "visits" && !r.visit) return false;
    if (
      p.category === "maintenance" &&
      !(r.visit || r.kind === "parts" || r.category === "СТО")
    )
      return false;
    if (p.category === "fuel" && r.kind !== "fuel") return false;
    if (!terms.length) return !p.query || p.category !== "all";
    const hay = tokens(
      [
        r.title,
        r.station,
        r.category,
        ...r.tags,
        r.note,
        ...r.comments,
        ...r.parts.map((x) => x.name),
        r.visit?.description,
        r.visit?.service,
        ...(r.visit?.labor ?? []).map((x) => x.name),
        ...(r.visit?.parts ?? []).map((x) => x.name),
      ].join(" "),
    );
    return terms.some((t) => hay.includes(t));
  });
  const inPeriod = (r: Expense) =>
    !(p.start || p.end) ||
    (/^\d{4}-\d\d-\d\d$/.test(r.date) &&
      (!p.start || r.date >= p.start) &&
      (!p.end || r.date <= p.end));
  const eligible = matches
    .filter(inPeriod)
    .filter(
      (r) =>
        p.action !== "total" || (r.status === "Підтверджено" && r.paid != null),
    );
  eligible.sort((a, b) =>
    p.order === "first"
      ? a.date.localeCompare(b.date)
      : b.date.localeCompare(a.date),
  );
  const cents = eligible.reduce(
    (sum, row) => sum + Math.round((row.paid ?? 0) * 100),
    0,
  );
  if (!Number.isSafeInteger(cents)) throw Error("total");
  return {
    rows: eligible,
    total: cents / 100,
    omitted: matches.filter(
      (r) => inPeriod(r) && (r.status !== "Підтверджено" || r.paid == null),
    ).length,
    undated: matches.filter(
      (r) => (p.start || p.end) && !/^\d{4}-\d\d-\d\d$/.test(r.date),
    ).length,
  };
}
