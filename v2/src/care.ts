import type { Expense, Vehicle } from "./types.ts";

export type Work = {
  id: string;
  name: string;
  km?: number;
  months?: number;
  warnKm?: number;
  warnDays?: number;
  manualDate?: string;
  manualKm?: number;
  links: string[];
  read?: string;
  later?: string;
  deferredKey?: string;
  source?: string;
  market?: string;
  conditions?: string;
};
export type Advice = {
  id: string;
  from: string;
  text: string;
  until?: string;
  ignored?: boolean;
  done?: string;
  rejected?: string[];
};
export type Snapshot = {
  at: string;
  versions: [string, number][];
  findings: [string, string | null][];
  open: string[];
};
export type Care = { jobs: Work[]; advice?: Advice[]; report?: Snapshot };
export const defaults = (): Care => ({
  jobs: [
    { id: "basic", name: "Базове ТО", links: [] },
    { id: "gear", name: "Олива КПП", links: [] },
  ],
});
export function localDay(now = new Date()) {
  return [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("-");
}
const dayMs = 86400000;
export function plusMonths(day: string, months: number) {
  const d = new Date(day + "T00:00:00Z"),
    n = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months + 1);
  d.setUTCDate(0);
  d.setUTCDate(Math.min(n, d.getUTCDate()));
  return d.toISOString().slice(0, 10);
}
export function plusDays(day: string, days: number) {
  return new Date(Date.parse(day) + days * dayMs).toISOString().slice(0, 10);
}
export const exact = (d: string) =>
  /^\d{4}-\d\d-\d\d$/.test(d) &&
  Number.isFinite(Date.parse(d)) &&
  new Date(d).toISOString().startsWith(d);
export function visitsFor(car: Vehicle) {
  const services = new Map(car.ledger.services.map((v) => [v.expense_id, v]));
  return car.ledger.items
    .filter((r) => r.kind === "visit")
    .map((r) => ({ ...r, visit: r.visit ?? services.get(r.id) }));
}
export function confirmed(rows: Expense[], today: string) {
  return rows
    .filter(
      (x) =>
        x.kind === "visit" &&
        x.status === "Підтверджено" &&
        exact(x.date) &&
        x.date <= today,
    )
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) ||
        (b.odometer_km ?? -1) - (a.odometer_km ?? -1),
    );
}
const pending =
  /рекоменд|потрібно|треба|необхідн|наступн|заплан|порад|планується|слід |варто |потребує|не міняли|не міняти|відмов|підляга|відклад|планує|пропозиц|замінити|не (?:викон|замін)|перевірити|бажано|не провод|до заміни|пропону/i;
const replace =
  /заміна|замінено|замінили|замінив|установлено|встановлено|смена|замена|replac|oil change/iu;
const oil = /олив|масл|мастил|oil/iu;
const gearbox =
  /кпп|кп\b|короб|трансміс|transmission|\batf\b|\bcvt\b|\bdsg\b|акп(?:\s|$)/iu;
export const systems = [
  ["basic", "Базове ТО"],
  ["gear", "Олива КПП"],
  ["fluid", "Гальмівна рідина"],
  ["discs", "Гальмівні диски"],
  ["pads", "Гальмівні колодки"],
  ["cooling", "Охолоджувальна рідина"],
  ["battery", "Акумулятор"],
] as const;
export function performed(row: Expense, key: string) {
  // Comments and purchased parts do not establish completion.
  const lines = [
    ...(row.visit?.labor ?? []).map((l) => l.name),
    row.title,
    row.visit?.description ?? "",
  ];
  return lines.some((line) =>
    line.split(/[.;\n]/).some((s) => {
      if (
        pending.test(s) ||
        /не виконано|не замінено|не було|відсутн|не проведено/i.test(s)
      )
        return false;
      if (
        key === "basic" &&
        /(базове|планове|регламентне)\s+то(?:$|[^а-яіїє])|виконано то(?:$|\s)/iu.test(
          s,
        )
      )
        return true;
      if (!replace.test(s)) return false;
      switch (key) {
        case "basic":
          return (
            oil.test(s) &&
            !gearbox.test(s) &&
            !/редуктор|роздат|гідропідсил|диференціал/iu.test(s) &&
            (/заміна (моторн[а-яії]* )?(олив|мастил|масл)/iu.test(s) ||
              !/фільтр(а|у)? (олив|масл)|маслян(ий|ого) фільтр/iu.test(s))
          );
        case "gear":
          return gearbox.test(s) && (oil.test(s) || /рідини|\batf\b/iu.test(s));
        case "air":
          return /повітр/iu.test(s) && /фільтр/iu.test(s) && !/салон/iu.test(s);
        case "cabin":
          return /салон/iu.test(s) && /фільтр/iu.test(s);
        case "fluid":
          return /гальм|тормоз/iu.test(s) && /рідин|жидкост/iu.test(s);
        case "discs":
          return /гальм|тормоз/iu.test(s) && /диск/iu.test(s);
        case "pads":
          return /колод/iu.test(s);
        case "cooling":
          return /антифриз|охолоджувальн/iu.test(s);
        case "battery":
          return /акумулятор|акб/iu.test(s);
        default:
          return false;
      }
    }),
  );
}
export function assess(
  job: Work,
  rows: Expense[],
  today: string,
  reading?: number,
) {
  const visit = rows.find(
    (row) => job.links.includes(row.id) || performed(row, job.id),
  );
  const manual = !!job.manualDate && (!visit || job.manualDate > visit.date);
  const source = manual ? undefined : visit;
  const date = source?.date ?? job.manualDate;
  const km = source ? source.odometer_km : job.manualKm;
  const atKm = km != null && job.km ? km + job.km : undefined;
  const atDate =
    date && exact(date) && job.months
      ? plusMonths(date, job.months)
      : undefined;
  const left = atKm != null && reading != null ? atKm - reading : undefined;
  const days = atDate
    ? (Date.parse(atDate) - Date.parse(today)) / dayMs
    : undefined;
  const level =
    (left != null && left < 0) || (days != null && days < 0)
      ? 3
      : left === 0 || days === 0
        ? 2
        : (left != null && left <= (job.warnKm ?? 0)) ||
            (days != null && days <= (job.warnDays ?? 0))
          ? 1
          : 0;
  const key = JSON.stringify([
    source?.id,
    source?.version,
    date,
    km,
    atKm,
    atDate,
    level,
  ]);
  const hidden = job.deferredKey === key && !!job.later && job.later > today;
  return {
    job,
    source,
    date,
    km,
    atKm,
    atDate,
    left,
    days,
    level,
    key,
    hidden,
    unread: level > 0 && !hidden && job.read !== key,
  };
}
export type Due = ReturnType<typeof assess>;
export function adviceFor(rows: Expense[], care: Care) {
  const saved = new Map((care.advice ?? []).map((a) => [a.id, a]));
  const list: Advice[] = [];
  for (const row of rows) {
    const seen = new Set<string>();
    for (const line of [...row.comments, row.note, row.visit?.description ?? ""]
      .flatMap((s) => (s || "").split(/[;\n]|(?<=\.)\s+/))
      .map((s) => s.trim())) {
      if (
        !line ||
        seen.has(line) ||
        !pending.test(line) ||
        /немає рекомендац|рекомендаці[йї] (немає|відсутні)/i.test(line)
      )
        continue;
      seen.add(line);
      const id = JSON.stringify([row.id, line]);
      list.push(saved.get(id) ?? { id, from: row.id, text: line });
    }
  }
  return list;
}
export function candidatesFor(note: Advice, rows: Expense[]) {
  const from = rows.find((r) => r.id === note.from);
  if (!from) return [];
  const words =
    note.text
      .toLowerCase()
      .match(/[а-яїєіґa-z]{4,}/gu)
      ?.filter(
        (w) =>
          !pending.test(w) &&
          !replace.test(w) &&
          !/замін|перевір|зробити|після|через|робот|стан|кожн|гальм|передн|задн/.test(
            w,
          ),
      )
      .map((w) => w.slice(0, 4)) ?? [];
  return rows.filter(
    (r) =>
      r.date > from.date &&
      !note.rejected?.includes(r.id) &&
      [
        r.title,
        r.visit?.description,
        ...(r.visit?.labor ?? []).map((l) => l.name),
      ].some(
        (l) =>
          l &&
          !pending.test(l) &&
          replace.test(l) &&
          words.some((w) => l.toLowerCase().includes(w)),
      ),
  );
}
export function reportFor(rows: Expense[], care: Care, at: string): Snapshot {
  const notes = adviceFor(rows, care);
  return {
    at,
    versions: rows.map((r) => [r.id, r.version]),
    findings: systems.map(([key, label]) => [
      label,
      rows.find(
        (row) =>
          performed(row, key) ||
          care.jobs.find((j) => j.id === key)?.links.includes(row.id),
      )?.id ?? null,
    ]),
    open: notes
      .filter((n) => !n.ignored && !rows.some((r) => r.id === n.done))
      .map((n) => n.id),
  };
}

// Estimate only from two confirmed readings at least a month apart. This
// estimate never participates in the due/overdue calculation.
export function forecast(
  car: Vehicle,
  atKm: number | undefined,
  today: string,
) {
  if (atKm == null) return;
  const readings = car.ledger.items
    .filter(
      (r) =>
        r.status === "Підтверджено" &&
        r.odometer_km != null &&
        exact(r.date) &&
        r.date <= today,
    )
    .sort(
      (a, b) => b.date.localeCompare(a.date) || b.odometer_km! - a.odometer_km!,
    );
  const last = readings[0];
  if (
    !last ||
    last.odometer_km! >= atKm ||
    Date.parse(today) - Date.parse(last.date) > 90 * dayMs
  )
    return;
  const prior = readings.find(
    (r) => Date.parse(last.date) - Date.parse(r.date) >= 30 * dayMs,
  );
  if (!prior || prior.odometer_km! >= last.odometer_km!) return;
  const days = Math.ceil(
    (((Date.parse(last.date) - Date.parse(prior.date)) / dayMs) *
      (atKm - last.odometer_km!)) /
      (last.odometer_km! - prior.odometer_km!),
  );
  if (days > 3650) return;
  const estimate = plusDays(last.date, days);
  return estimate >= today ? estimate : undefined;
}
