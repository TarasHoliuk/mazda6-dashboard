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

const { duplicateCheck, mergeDebits } = await import("../src/bank.ts");
const mono =
  csvDebits(`Дата i час операції,Деталі операції,MCC,Сума в валюті картки (UAH),Сума в валюті операції,Валюта,Сума кешбеку (UAH)
02.04.2026 15:00:10,Sample,5541,-440.50,-10,USD,0
02.04.2026 15:01:00,Sample,5541,-440.50,-10,USD,0
02.04.2026 15:02:00,Sample,5541,440.50,10,USD,0`);
assert.equal(mono.length, 2);
assert.equal(mono[0].paid, 440.5);
assert.equal(mono[0].bank, "monobank");
assert.equal(mono[1].time, "15:01:00");
const privat = table([
  ["Виписка"],
  [
    "Дата",
    "Категорія",
    "Картка",
    "Опис операції",
    "Сума в валюті картки",
    "Валюта картки",
  ],
  ["02.04.2026 15:00:10", "Авто", "masked", "Sample", "-440.50", "UAH"],
  ["04.04.2026", "Авто", "masked", "LuxWash", "-50", "UAH"],
  ["05.04.2026", "Інше", "masked", "Автоплатіж", "-10", "UAH"],
]);
assert.equal(privat[0].bank, "ПриватБанк");
assert.equal(privat[0].suggested, true);
assert.equal(privat[1].suggested, false);
assert.equal(privat[1].category, "Автомобіль");
assert.equal(privat[2].category, "");
assert.equal(mergeDebits(mono, mono).length, 2);
assert.equal(mergeDebits(mono, privat).length, 5);
assert.equal(mergeDebits([mono[0]], [mono[0], mono[0]]).length, 2);
assert(duplicateCheck(mono, [])(mono[1]));
assert(duplicateCheck(privat, [seedDebit(mono[0])])(privat[0]));
assert(!duplicateCheck(privat, [])(privat[1]));
const example = Array.from({ length: 4100 }, (_, i) => ({
  ...mono[0],
  id: String(i),
  paid: i + 1,
}));
assert.equal(mergeDebits(example, example).length, 4100);
console.log(
  "PASS multi-bank UAH amounts, auto suggestions, large overlapping exports, repeated purchases",
);

import { charge, expenseAmount, documentWarning } from "../src/bank.ts";
import {
  batches,
  classify,
  encodeGroup,
  reviewGroups,
} from "../src/statementAI.ts";
{
  const row = { ...rows[0], name: "АЗС", category: "АЗС", paid: 3364 };
  const doc = {
    ...seedDebit(row),
    kind: "fuel",
    paid: 3279.87,
    receipt_total: 3364,
  };
  assert.equal(charge(doc), 3364);
  assert.equal(expenseAmount(doc, 3364), 3279.87);
  assert.equal(reconcile([row], [doc]).size, 1);
  assert.equal(reconcile([row, row], [doc]).size, 0);
  assert(duplicateCheck([row], [doc])(row));
  assert.equal(
    documentWarning("Виписки немає. Немає дати.", true),
    "Немає дати.",
  );
  const payments = [1, 2, 3].map((n) => ({
    ...row,
    id: String(n),
    date: "2026-0" + n + "-11",
    transfer: true,
    name: "Ім’я 123456",
    category: "",
  }));
  const input = [
    ...payments,
    { ...row, id: "d", category: "", name: "Аванс за шини" },
    { ...row, id: "n", category: "", name: "NovaPay" },
    { ...row, id: "a", paid: 220 },
  ];
  const out = await classify(input, async (wire) => {
    assert(!/Ім’я|123456|3364|2026|NovaPay/u.test(wire));
    return {
      provider: "codex",
      classes: JSON.parse(wire.slice(7)).map(() => "review"),
    };
  });
  assert.equal(out.success, 1);
  assert(out.rows.every((x) => x.suggested));
  assert.deepEqual(
    reviewGroups(out.rows).map((g) => g.items.length),
    [3, 2],
  );
  for (const bad of [
    null,
    { classes: ["other"], provider: "codex" },
    { classes: ["bad"], provider: "codex" },
  ])
    assert.equal((await classify(input, async () => bad)).success, 0);
  assert.equal(
    (
      await classify(input, async () => {
        throw Error();
      })
    ).success,
    0,
  );
  const packets = batches(
    new Map(
      Array.from({ length: 100 }, (_, i) => ["тест ".repeat(10) + i, []]),
    ),
  );
  assert.equal(packets.flat().length, 100);
  assert(packets.every((p) => encodeGroup(p).length <= 600));
}
import { paymentSearch } from "../src/bank.ts";
{
  const row = {
    ...rows[0],
    name: "Магазин товарів",
    date: "2026-04-12",
    paid: 1250.55,
    category: "",
  };
  assert(paymentSearch("12.04 магазин 1 250,55")(row));
  assert(paymentSearch("1250.55 МАГАЗИН")(row));
  assert(!paymentSearch("12.04 інший 1250")(row));
}

// BANK-02. Synthetic workshop act, notes and a separate same-day purchase.
const { visitReview } = await import("../src/bank.ts");
const act = {
  id: "visit",
  kind: "visit",
  date: "",
  paid: 0,
  comments: ["Перевірити підвіску"],
  visit: {
    service: "BRS",
    labor: Array.from({ length: 7 }, (_, i) => ({
      name: "Робота " + i,
      amount_uah: 1000,
    })),
    parts: Array.from({ length: 4 }, (_, i) => ({
      name: "Деталь " + i,
      amount_uah: 2357.5,
    })),
  },
};
const bill = { id: "payment", name: "BRS", date: "2026-12-01", paid: 16430 };
const extra = { id: "parking", name: "Parking", date: bill.date, paid: 25 };
const statementRows = [bill, extra];
const audit = visitReview(act, bill);
assert.equal(audit.work, 7000);
assert.equal(audit.materials, 9430);
assert.equal(audit.total, 16430);
assert.equal(audit.paidDifference, -16430);
assert.equal(audit.bankDifference, 0);
assert.ok(audit.conflict && audit.incomplete);
assert.deepEqual(audit.notes, act.comments);
assert.equal(reconcile(statementRows, [act]).size, 0);
const settled = { ...act, paid: bill.paid, date: bill.date };
const different = visitReview(settled, {
  ...bill,
  paid: 16429.99,
  date: "2026-12-02",
});
assert.ok(different.dateConflict && different.amountConflict);
assert.equal(different.bankDifference, -0.01);
assert.equal(visitReview(settled, bill).conflict, false);
assert.equal(
  visitReview({
    ...act,
    visit: { ...act.visit, parts: [{ amount_uah: null }] },
  }).total,
  null,
);
const paidOnce = reconcile(statementRows, [settled]);
assert.equal(paidOnce.get(act.id), bill);
assert.deepEqual(
  statementRows.filter((x) => ![...paidOnce.values()].includes(x)),
  [extra],
);
assert.equal(
  reconcile(statementRows, [settled, { ...settled, id: "second" }]).size,
  0,
);
console.log(
  "PASS single visit, recommendations, partial act, date conflict, cent delta and separate debit",
);
