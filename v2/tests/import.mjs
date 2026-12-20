import assert from "node:assert/strict";
import { fingerprint, parseRecords, template } from "../src/importRecords.ts";
import demo from "../src/demo.ts";

for (const format of ["csv", "json"]) {
  const blank = template(format);
  assert.match(blank, /Підтверджено/);
  assert.deepEqual(parseRecords(blank, format), { rows: [], errors: [] });
}

const base = {
  id: "untrusted",
  version: 55,
  vehicleId: "do-not-copy",
  date: "2024-02-29",
  title: 'Назва "в лапках"; тест',
  source: "Картка",
  category: "Догляд",
  kind: "expense",
  paid: 15.25,
  tags: ["Тег Б", "Тег А"],
  comments: ["Один", "Два"],
};
const mileage = { kind: "mileage", odometer_km: 0, date: base.date };
const examples = [
  ...demo.ledger.items.map((r) => ({
    ...r,
    visit: demo.ledger.services.find((v) => v.expense_id === r.id),
  })),
  mileage,
];
const parsed = parseRecords(JSON.stringify(examples), "json");
assert.deepEqual(parsed.errors, []);
assert.equal(parsed.rows.length, examples.length);
assert.equal(new Set(parsed.rows.map((r) => r.kind)).size, 5);
for (const [i, r] of parsed.rows.entries()) {
  assert.equal(r.version, 0);
  assert.notEqual(r.id, examples[i].id);
  assert.match(r.id, /^[a-f0-9-]{36}$/);
  if (r.visit) assert.equal(r.visit.expense_id, r.id);
  if (r.kind !== "mileage")
    assert.equal(fingerprint(r), fingerprint(examples[i]));
}
const parse = (r) => parseRecords(JSON.stringify([r]), "json");
const row = parse(base).rows[0];
assert.equal(row.vehicleId, undefined);
assert.equal(
  fingerprint(row),
  fingerprint({
    ...row,
    id: "different",
    version: 4,
    tags: ["тег а", "тег б"],
  }),
);
assert.notEqual(fingerprint(row), fingerprint({ ...row, paid: 15.26 }));
assert.equal(parse({ ...base, date: "2024-02" }).rows[0].date, "2024-02");
for (const bad of [
  { date: "2023-02-29" },
  { date: "2025-13" },
  { paid: -1 },
  { paid: "1,234" },
  { status: "На звірку" },
  { kind: "toString" },
  { kind: "fuel" },
  { kind: "mileage" },
  { kind: "visit", visit: [] },
  { tags: [{}] },
  { liters: 4 },
  { kind: "parts", parts: [{}] },
]) {
  const result = parse({ ...base, ...bad });
  assert.equal(result.rows.length, 0);
  assert.match(result.errors[0], /Запис 1/);
}
const csvRow = (changes = {}) => {
  const fields = [
    base.date,
    "Витрата",
    base.title,
    base.category,
    "Тег Б | Тег А",
    base.source,
    "Підтверджено",
    "15,25",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "Один\nДва",
    "", "",
    "",
  ];
  return Object.assign(fields, changes)
    .map((s) => '"' + s.replaceAll('"', '""') + '"')
    .join(";");
};
const csv = template("csv") + csvRow();
const roundtrip = parseRecords(csv, "csv");
assert.deepEqual(roundtrip.errors, []);
assert.equal(fingerprint(roundtrip.rows[0]), fingerprint(row));
const n = csv.split("\n").length + 1;
const partial = parseRecords(csv + "\r\n" + csvRow({ 6: "На звірку" }), "csv");
assert.equal(partial.rows.length, 1);
assert.match(partial.errors[0], new RegExp("Рядок " + n + " .*Підтверджено"));
assert.ok(parseRecords(csv + '\n"oops', "csv").errors.length);
assert.ok(parseRecords("not json", "json").errors.length);
const visit = parseRecords(
  template("csv") +
    csvRow({
      1: "Візит на СТО",
      3: "СТО",
      11: "Сервіс",
      13: "10,25",
      14: "5",
      15: JSON.stringify([{ name: "Огляд", amount_uah: 10.25 }]),
      16: JSON.stringify([
        { name: "Гвинт", quantity: 1, unit: "шт.", amount_uah: 5 },
      ]),
    }),
  "csv",
);
assert.deepEqual(visit.errors, []);
assert.equal(visit.rows[0].visit.parts[0].amount_uah, 5);
assert.equal(visit.rows[0].visit.labor[0].amount_uah, 10.25);
console.log("Import tests passed");
