import assert from "node:assert/strict";
import {
  csvDebits,
  pdfDebits,
  reconcile,
  seedDebit,
  selectDebits,
  table,
} from "../src/bank.ts";
import { parseDraft, startDraft } from "../src/eventDraft.ts";
const rows =
  csvDebits(`Дата і час операції;Опис;MCC;Сума в валюті картки;Валюта картки
10.06.2026 17:48;"BRS; СТО";7538;-1 234,50;UAH
10.06.2026;Повернення;7538;5,00;UAH
11.06.2026;Паркінг;7523;-25,00;USD
12.06.2026;Аптека;5912;-12,00;UAH
31.02.2026;АЗС;5541;-12;UAH`);
assert.equal(rows.length, 2);
assert.equal(rows[0].paid, 1234.5);
assert.equal(rows[1].category, "");
assert.deepEqual(parseDraft(startDraft(seedDebit(rows[0]))).errors, {});
assert.equal(
  csvDebits("Date,Description,Amount\n2026-09-30,OKKO,-500.03")[0].paid,
  500.03,
);
assert.equal(
  table([
    ["Дата", "Опис", "Дебет"],
    ["10.06.2026", "АЗС", "45"],
  ])[0].paid,
  45,
);
assert.equal(
  pdfDebits(["10.06.2026 12:30 BRS −1 234,50 UAH", "11.06.2026 +123,00 UAH"])[0]
    .paid,
  1234.5,
);
const doc = { id: "doc", date: "2026-06-10", paid: 1234.5 };
assert.equal(reconcile(rows, [doc]).get(doc.id), rows[0]);
assert.equal(reconcile(rows, [doc, { ...doc, id: "other" }]).size, 0);
assert.equal(reconcile([...rows, { ...rows[0], id: "other" }], [doc]).size, 0);
assert.equal(reconcile(rows, [{ ...doc, paid: 523 }]).size, 0);
assert.equal(
  reconcile(rows, [{ ...doc, paid: null, visit: { service: "BRS" } }]).size,
  1,
);
console.log("PASS statement parsing, dates, signs, MCC and unique matches");

assert.equal(
  selectDebits(rows, "Лише заправки", { start: "", end: "", query: "" })[0]
    .hidden,
  true,
);
assert.equal(
  selectDebits(rows, "Аптека — це витрата на авто", {
    start: "",
    end: "",
    query: "",
  })[1].category,
  "За описом",
);
