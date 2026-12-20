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
