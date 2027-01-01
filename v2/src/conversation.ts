export type Turn = {
  id: string;
  text: string;
  time: number;
  updated?: number;
  photos?: number;
  files?: number;
  answer?: string;
  task?: string;
  matches?: Link[];
};
export type Thread = { id: string; turns: Turn[] };
export function pack(turns: Turn[], text: string, id = "") {
  const limit = id ? 1500 : 600;
  const prefix = "@vm1:" + id + "\n";
  const prior: string[] = [];
  // Keep the latest document operation across short follow-ups, even after intervening questions.
  const anchor = id
    ? turns
        .slice()
        .reverse()
        .find((t) => t.task)
    : undefined;
  for (const t of [...turns].reverse()) {
    const row = JSON.stringify([t.text, t.task || ""]);
    const test = prior.concat(row).reverse();
    if (
      prefix.length + text.length + test.join(",").length + 3 <= limit &&
      prior.length < 4
    )
      prior.push(row);
  }
  if (anchor && !prior.includes(JSON.stringify([anchor.text, anchor.task]))) {
    const row = JSON.stringify(["", anchor.task]);
    while (
      prior.length &&
      (prior.length >= 4 ||
        prefix.length + text.length + prior.join(",").length + row.length + 4 >
          limit)
    )
      prior.pop();
    if (
      prefix.length + text.length + prior.join(",").length + row.length + 4 <=
      limit
    )
      prior.push(row);
  }
  return !id && !prior.length
    ? text
    : prefix + "[" + prior.reverse().join(",") + "]\n" + text;
}
export function unpack(raw = "") {
  const m = /^@vm1:([0-9a-f-]{36})\n[^\n]*\n/.exec(raw);
  return m ? { id: m[1], text: raw.slice(m[0].length) } : { id: "", text: raw };
}

type DocumentJob = {
  state: string;
  pages?: number[];
  result?: { document?: string; pages?: number[]; clarification?: string };
};
export function attachmentStatus(job: DocumentJob, ambiguous = false) {
  const pages = job.pages ?? job.result?.pages ?? [];
  const label = pages.length ? "Фото " + pages.join(", ") : "Документ";
  const issue =
    job.state === "failed" || job.result?.document === "unknown"
      ? "не вдалося прочитати"
      : job.state !== "review"
        ? ""
        : ambiguous
          ? "немає однозначного збігу"
          : job.result?.clarification
            ? "потрібне уточнення"
            : "";
  const status =
    job.state === "queued"
      ? "у черзі"
      : job.state === "running"
        ? "обробляється"
        : [pages.length > 1 && "об’єднано", issue || "чернетка"]
            .filter(Boolean)
            .join(", ");
  return { label, issue, text: label + " — " + status };
}

export type Link = [string, number];
// Keep the body inside the 6 KB chat_history limit, including JSONB spacing
// and up to 600 characters of user text. No amount, title or note is copied.
export function searchLinks(
  rows: { id: string; version: number }[],
  text: string,
) {
  const matches: Link[] = [];
  const size = (value: unknown) =>
    new TextEncoder().encode(JSON.stringify(value)).length;
  let remaining = 5450 - size(text);
  for (const { id, version } of rows) {
    if (matches.length >= 50) break;
    const pair: Link = [id, version];
    remaining -= size(pair) + 4;
    if (remaining < 0) break;
    matches.push(pair);
  }
  return matches;
}

export function resolveLinks<T extends { id: string; version: number }>(
  matches: Link[],
  rows: T[],
) {
  const found = new Map(rows.map((r) => [r.id, r]));
  const changed = new Set<string>();
  const current: T[] = [];
  for (const [id, version] of matches) {
    const row = found.get(id);
    if (!row) continue;
    current.push(row);
    if (row.version !== version) changed.add(id);
  }
  return { current, changed, missing: matches.length - current.length };
}
