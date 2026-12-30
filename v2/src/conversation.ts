export type Turn = {
  id: string;
  text: string;
  time: number;
  updated?: number;
  photos?: number;
  files?: number;
  answer?: string;
  task?: string;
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
