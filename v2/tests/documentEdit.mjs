import { documentIndex } from "../src/documentIndex.ts";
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
assert(editingDocument(text, false, 0));
assert(editingDocument("Виправ цей запис за випискою", true, 0));
assert(!editingDocument("Зміни суму комплекту запчастин на 1475", false, 0));
assert(
  !editingDocument(
    "Фотографії з майстерні прикріпи до останнього візиту, заправку внеси окремо.",
    true,
    2,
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

import { photoMatches, suggested } from "../src/match.ts";
const request =
  "Зістав фото з наявними записами, прикріпи кожне і заповни тип та ціну з бонусами й без них";
assert(!editingDocument(request, true, 4));
assert(!editingDocument("Відредагуй запис за фото", true, 1));
const fuel = {
  ...row,
  kind: "fuel",
  station: "АЗС",
  liters: 25,
  fuel_type: "А95",
  paid: 2100,
};
const photo = {
  kind: "fuel",
  station: "АЗС філія",
  date: row.date,
  liters: 25,
  paid: 1900,
  gross_uah: 2000,
  receipt_total: 2100,
  fuel_type: "A-95 Premium",
};
const other = {
  ...fuel,
  id: "other",
  date: "2026-01-01",
  liters: 32,
  paid: 1500,
};
const candidates = photoMatches([other, { ...row, id: "part" }, fuel], photo);
assert.equal(suggested(candidates).id, row.id);
assert(candidates[0].reasons.includes("чек"));
assert(!suggested(photoMatches([fuel, { ...fuel, id: "ambiguous" }], photo)));
assert(!suggested(photoMatches([other], photo)));
const updated = propose(fuel, [photo], request, undefined, [
  "paid",
  "gross_uah",
  "fuel_type",
]);
const parsed = parseDraft(updated.draft, fuel);
assert.deepEqual(parsed.errors, {});
assert.equal(parsed.event.gross_uah, 2000);
assert.equal(parsed.event.paid, 1900);
assert.equal(parsed.event.station, fuel.station);
assert.equal(parsed.event.fuel_type, photo.fuel_type);
assert.equal(
  propose(fuel, [photo], request, undefined, ["fuel_type"]).draft.paid,
  "2100",
);
console.log("PASS image routing, document matches and selective edits");
assert(
  !editingDocument(
    "Перше наповнення. Звір виписки, акт і чек одного візиту, покажи усі витрати",
    true,
    0,
  ),
);
assert.equal(
  propose(fuel, [photo], request, { paid: 2100, date: photo.date }, ["paid"])
    .draft.paid,
  "1900",
);

const indexed = [
  { id: "old", date: "2025-01", photoCount: 2 },
  { id: "none", date: "2026-03-05", photoCount: 0 },
  { id: "undated", date: "", photoCount: 1 },
  { id: "new", date: "2026-01-03", photoCount: 3 },
  { id: "unknown", date: "2026-01-02" },
];
const listing = documentIndex({ ledger: { items: indexed } });
assert.equal(listing.total, 6);
assert.equal(listing.missing, true);
assert.deepEqual(
  listing.rows.map(({ r }) => r.id),
  ["new", "old", "undated"],
);
assert.equal(listing.rows[1].r, indexed[0]);
assert.deepEqual(documentIndex({ ledger: { items: [indexed[1]] } }), {
  rows: [],
  total: 0,
  missing: false,
});
const otherCar = documentIndex({
  ledger: { items: [{ id: "new", date: "2024-02-02", photoCount: 1 }] },
});
assert.equal(otherCar.total, 1);
assert.equal(otherCar.rows[0].r.date, "2024-02-02");
console.log(
  "PASS document index, per-car grouping, partial dates, empty and missing counts",
);
