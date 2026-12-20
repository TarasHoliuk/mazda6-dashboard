import assert from "node:assert/strict";
import { rank } from "../src/match.ts";
const items = ["СТО БРС", "НІКО-ЗАХІД", "СТО БРС"].map((service, i) => ({
  visit: { service },
  id: i,
  date: "2025-01-0" + (i + 1),
  paid: 100 + i,
}));
const top = (message, doc = {}) => rank(items, doc, message, true)[0].row.id;
assert.equal(top("Це перший візит до BRS"), 0);
assert.equal(top("останній візит до БРС"), 2);
assert.equal(top("це знікозахід"), 1);
assert.equal(top("по сумі та даті", { paid: 101, date: items[1].date }), 1);
assert.equal(top("BRS", { hint: { order: "first" }, paid: 102 }), 2);
assert.equal(rank(items, {}, "", true)[0].score, 0);
console.log("PASS matching");
assert.equal(rank([{visit:{service:"BRS Service"},date:"2026-01-01"}],{},"це до останнього БРС",true)[0].score,12);
assert.equal(top("Перші два фото до останнього візиту BRS"), 2);
assert.equal(top("Останнє фото з першого візиту БРС"), 0);
assert.equal(top("Перше фото до останнього візиту БРС"), 2);
