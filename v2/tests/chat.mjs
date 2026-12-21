import assert from "node:assert/strict";
import { intent, rank, money } from "../src/chatSearch.ts";
const msg =
  "Хочу виправити запис, де я купляв фарби. Там сума приблизно 1 200 з лишнім гривень. Хочу змінити її на 1 475";
const rows = [
  { id: "other", paid: 1200 },
  { id: "paint", paid: 1260.75 },
  { id: "wrong", paid: 1475 },
].map((x) => ({ ...x, kind: "expense", tags: [], date: "2026-01-01" }));
const names = new Map([
  ["other", "Мийка"],
  ["paint", "Набір фарб"],
  ["wrong", "Паркування"],
]);
for (const hint of [
  undefined,
  { query: "фарби", old: "1 200", new: "1 475" },
  { query: "Мийка", old: "600", new: "800" },
]) {
  const q = intent(msg, hint);
  assert.equal(q.old, 1200);
  assert.equal(q.next, 1475);
  assert.deepEqual(
    rank(rows, names, q).map((x) => x.id),
    ["paint", "other"],
  );
}
assert.equal(intent("Фарби на 1200").old, 1200);
assert.equal(intent("Зміни фарби на 1 475,25").next, 1475.25);
assert.equal(intent("Заміни 12 на 15%").next, undefined);
assert.equal(intent("Не змінюй на 800").next, undefined);
assert.equal(intent("Фарби", { new: "20" }).next, undefined);
assert.equal(intent("Зміни суму на 127.345").next, undefined);
assert.equal(money("-1"), undefined);
assert.equal(money("0"), undefined);
console.log("PASS chat search and amounts");

import { plan, evaluate } from "../src/chatSearch.ts";
const today = new Date(2026, 11, 21);
const total = plan(
  "Скільки я витратив на обслуговування автомобіля за останні три місяці?",
  undefined,
  today,
);
assert.equal(total.start, "2026-09-21");
assert.equal(total.end, "2026-12-21");
const base = {
  ...rows[0],
  kind: "visit",
  comments: [],
  parts: [],
  status: "Підтверджено",
  title: "Діагностика",
  visit: { service: "БРС", labor: [], parts: [] },
  paid: 123.1,
  date: "2026-10-10",
};
const table = [
  base,
  {
    ...base,
    id: "2",
    paid: 10.2,
    date: "2026-12-04",
    comments: ["Ремонт підвіски"],
  },
  { ...base, id: "3", kind: "fuel", visit: null },
  { ...base, id: "4", date: "2026-09-20" },
  { ...base, id: "5", status: "На звірку" },
];
assert.equal(evaluate(table, total).total, 133.3);
const comment = plan(
  "Знайди останній візит на BRS і додай коментар про необхідність заміни амортизаторів.",
);
assert.equal(comment.action, "comment");
assert.equal(evaluate(table, comment).rows[0].id, "2");
assert.equal(
  evaluate(table, plan("Знайди всі записи, пов’язані з ремонтом підвіски."))
    .rows.length,
  1,
);
assert.equal(
  plan("останні три місяці", undefined, new Date(2026, 4, 31)).start,
  "2026-02-28",
);
console.log(
  "PASS last visit, search in comments and confirmed maintenance totals",
);
