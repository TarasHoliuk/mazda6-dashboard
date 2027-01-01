import assert from "node:assert/strict";
import { pack, unpack } from "../src/conversation.ts";
const id = crypto.randomUUID();
const first = {
  id,
  text: "Зістав ОККО з журналом\nі прикріпи фото",
  task: "fuel edit_attach paid gross_uah fuel_type",
  time: 1,
  answer: "private summary",
};
const next = "Зроби те саме\nдля цих чотирьох";
const envelope = pack([first], next, id);
assert.deepEqual(unpack(envelope), { id, text: next });
assert.ok(envelope.includes("ОККО") && !envelope.includes(first.answer));
assert.deepEqual(JSON.parse(envelope.split("\n")[1]), [
  [first.text, first.task],
]);
assert.equal(pack([], next), next);
assert.equal(unpack("старий запит").text, "старий запит");
const many = [
  first,
  ...Array.from({ length: 50 }, (_, i) => ({
    ...first,
    text: "Запит " + i,
    task: "",
  })),
];
for (const turn of ["я".repeat(600), next, ""]) {
  const doc = pack(many, turn, id);
  assert.ok(doc.length <= 1500 && doc.includes("edit_attach"));
  assert.equal(unpack(doc).text, turn);
  assert.ok(pack(many, turn).length <= 600);
  assert.ok(JSON.parse(doc.split("\n")[1]).length <= 4);
}

import { attachmentStatus } from "../src/conversation.ts";
const review = { state: "review", pages: [1, 2] };
assert.match(attachmentStatus(review).text, /Фото 1, 2 — об’єднано/);
assert.equal(attachmentStatus(review).issue, "");
assert.match(
  attachmentStatus({ ...review, pages: [3] }, true).text,
  /немає однозначного/,
);
assert.match(
  attachmentStatus({ ...review, pages: [4], result: { document: "unknown" } })
    .text,
  /Фото 4 — не вдалося/,
);
assert.match(
  attachmentStatus({ state: "failed", pages: [4] }).text,
  /Фото 4 — не вдалося/,
);

import { searchLinks, resolveLinks } from "../src/conversation.ts";
import { Journal } from "../src/journal.ts";
const matches = searchLinks(
  [
    { id: "a", version: 1, note: "private" },
    { id: "b", version: 2 },
    { id: "c", version: 4 },
  ],
  "пошук",
);
assert.deepEqual(matches, [
  ["a", 1],
  ["b", 2],
  ["c", 4],
]);
const current = resolveLinks(matches, [
  { id: "c", version: 4 },
  { id: "b", version: 3 },
  { id: "other", version: 2 },
]);
assert.equal(current.missing, 1);
assert.deepEqual([...current.changed], ["b"]);
assert.deepEqual(
  current.current.map((x) => x.id),
  ["b", "c"],
);
assert.equal(
  searchLinks(Array(100).fill({ id: "a", version: 1 }), "").length,
  50,
);
let remote = { version: 1 };
const client = {
  from(t) {
    assert.equal(t, "expenses");
    return this;
  },
  select() {
    return this;
  },
  eq(k, v) {
    assert.equal(v, k === "vehicle_id" ? "car" : "a");
    return this;
  },
  async maybeSingle() {
    return { data: remote };
  },
};
const journal = new Journal(client);
const row = { id: "a", version: 1 };
await journal.assertVersion("car", row);
remote = { version: 2 };
await assert.rejects(journal.assertVersion("car", row), /змінився/);
remote = null;
await assert.rejects(journal.assertVersion("car", row), /видалений/);
console.log(
  "PASS linked results, attachment explanations and stale version checks",
);
