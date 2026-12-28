import assert from "node:assert/strict";
import { editingDocument, matchTitles, propose } from "../src/documentEdit.ts";
import { parseDraft } from "../src/eventDraft.ts";
const row = {
  id: "s",
  kind: "parts",
  title: "Комплект запчастин з S-line",
  paid: 7627.43,
  version: 4,
  source: "ПриватБанк",
  date: "2026-12-03",
  parts: [],
  tags: [],
  comments: ["Зберегти"],
};
const text =
  'Є запис, який називається ось так: "Комплект запчастин з S-line". До нього є прикріплене фото з вартістю і кількістю кожної запчастини. Ти маєш відредагувати цей запис';
assert(editingDocument(text, false));
assert(editingDocument("Виправ цей запис за випискою", true));
assert(!editingDocument("Зміни суму комплекту запчастин на 1475", false));
assert(
  !editingDocument(
    "Фотографії з майстерні прикріпи до останнього візиту, заправку внеси окремо.",
    true,
  ),
);
const matches = matchTitles([row, { ...row, id: "b" }], new Map(), text);
assert(matches[0].score >= 10000 && matches[0].score === matches[1].score);
const doc = {
  visit: {
    parts: [
      { name: "Фільтр", quantity: 2, unit_price_uah: 125.33 },
      { name: "Свічка", quantity: 3, amount_uah: 300.03 },
    ],
  },
};
const { draft } = propose(row, [doc], text);
assert.equal(draft.paid, "550,69");
assert.equal(draft.parts[1].price, "100,01");
assert.equal(draft.parts[0].amount, "250,66");
const { errors, event } = parseDraft(draft, row);
assert.deepEqual(errors, {});
assert.equal(event.version, 4);
assert.equal(event.id, row.id);
assert.equal(event.paid, 550.69);
assert.deepEqual(event.comments, row.comments);
assert.equal(row.paid, 7627.43);
assert.equal(row.parts.length, 0);
const bank = propose(row, [doc], "Виправ суму, дату і банк", {
  bank: "monobank",
  paid: 530,
  date: "2026-12-04",
});
assert.equal(bank.draft.source, "monobank");
assert.equal(bank.draft.date, "2026-12-04");
assert.equal(bank.draft.paid, "530");
assert(bank.warnings.length);
console.log("PASS document revisions");
const dated = propose(
  row,
  [{ ...doc, date: "2026-12-05", paid: 500 }],
  "Зміни тільки дату за фото",
);
assert.equal(dated.draft.paid, "7627,43");
assert.equal(dated.draft.date, "2026-12-05");
assert.equal(dated.draft.parts.length, 0);
