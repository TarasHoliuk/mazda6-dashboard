import type { Expense } from "./types";
export type Hint = { query?: string; old?: string; new?: string };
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
