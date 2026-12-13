import assert from "node:assert/strict";
import { chartColor, inRange, spendingBreakdown } from "../src/breakdown.ts";
import { startDraft, parseDraft, newPart } from "../src/eventDraft.ts";

const day = "2024-02-29";
assert.ok(inRange(day, day, day));
assert.ok(inRange(day, "", day));
assert.ok(inRange(day, day));
assert.ok(!inRange(day, "2024-03-01"));
assert.ok(!inRange(day, "", "2024-02-28"));
assert.ok(inRange("2024-02", day, day));
assert.ok(!inRange("2024-03", "", day));
assert.ok(inRange(""));
assert.ok(!inRange("", day));

const rows = [
  { date: day, paid: 10.01, category: "A", tags: ["B", "A", "B"] },
  { date: day, paid: 1, category: "A", tags: [] },
  { date: "2024-03-01", paid: 0.01, category: "A", tags: ["B"] },
];
const tagged = spendingBreakdown(rows, true);
assert.equal(tagged.monthly.get("2024-02").get("A"), 501);
assert.equal(tagged.monthly.get("2024-02").get("B"), 500);
assert.equal(tagged.monthly.get("2024-02").get("Без тегів"), 100);
for (const { label, value } of tagged.cats) {
  const stacked = tagged.months.reduce(
    (sum, m) => sum + (tagged.monthly.get(m).get(label) ?? 0),
    0,
  );
  assert.equal(stacked, Math.round(value * 100));
}
assert.deepEqual(spendingBreakdown(rows, false).cats, [
  { label: "A", value: 11.02, color: chartColor("A", false) },
]);

const d = {
  ...startDraft(),
  kind: "visit",
  date: day,
  source: "Test",
  service: "Example",
  paid: "30,33",
  labor: [
    { name: "test", amount: "0,10" },
    { name: "test2", amount: "0.20" },
  ],
  parts: [{ ...newPart(), name: "example", quantity: "3", price: "10,01" }],
};
const result = parseDraft(d);
assert.deepEqual(result.errors, {});
assert.equal(result.event.visit.labor_total_uah, 0.3);
assert.equal(result.event.visit.parts_total_uah, 30.03);
d.parts[0].amount = "21,50";
assert.equal(parseDraft(d).event.visit.parts_total_uah, 21.5);
assert.ok(parseDraft(d).errors.paid);
d.parts = [];
assert.equal(parseDraft(d).event.visit.parts_total_uah, null);
d.labor = [];
assert.deepEqual(parseDraft(d).errors, {});
console.log(
  "PASS inclusive dates, tag allocation, visit subtotals and invoice overrides",
);
for (const byTag of [false, true]) {
  const sampleRow = {
    date: day,
    paid: 10,
    category: "Моя назва",
    tags: ["Моя назва"],
  };
  const before = spendingBreakdown([sampleRow], byTag).cats[0].color;
  const after = spendingBreakdown([...rows, sampleRow], byTag).cats.find(
    (x) => x.label === "Моя назва",
  );
  assert.equal(after.color, before);
  assert.equal(chartColor(" МОЯ НАЗВА ", byTag), before);
}
assert.equal(chartColor("Пальне", false), "#e1a332");
assert.notEqual(chartColor("Моя назва", true), chartColor("Моя назва", false));

import { driving, brands, stationColor, stationName } from "../src/fuel.ts";
import { Journal, indexRow, hydrate } from "../src/journal.ts";
assert.equal(stationName("АЗС ОККО"), "OKKO");
assert.equal(stationColor("укрнафта"), stationColor("UKRNAFTA"));
assert.equal(
  new Set(brands.map(([name]) => stationColor(name))).size,
  brands.length,
);
const readings = [0, 1, 2].map((i) => ({
  kind: "fuel",
  date: "2025-01-0" + (i + 1),
  odometer_km: 4000 + i * 100,
  liters: 6 + i,
  status: "Підтверджено",
}));
assert.equal(driving(readings, 900).km, 200);
assert.equal(driving(readings, 900).rate, 7.5);
assert.equal(driving(readings, 900, "2025-01-02").rate, 8);
assert.equal(driving(readings, 900, "", "2025-01-01").km, null);
assert.equal(driving(readings.slice(0, 1), 500).rate, 1.2);
const raw = {
  id: "sample",
  version: 1,
  kind: "visit",
  expense_tags: [],
  service_visits: [{ service: "Workshop" }],
};
const row = indexRow(raw);
const detail = {
  id: "sample",
  version: 1,
  title: "Test",
  expense_comments: [
    { ord: 2, body: "b" },
    { ord: 1, body: "a" },
  ],
  expense_parts: [],
  service_visits: { service_labor: [{ ord: 1, name: "Check" }] },
};
assert.deepEqual(hydrate(row, detail).comments, ["a", "b"]);
assert.throws(() => hydrate(row, { ...detail, version: 2 }));
let calls = 0;
const stub = {
  from() {
    return this;
  },
  select() {
    return this;
  },
  eq() {
    return this;
  },
  in() {
    return this;
  },
  limit(n) {
    assert.equal(n, 50);
    calls++;
    return Promise.resolve({ data: [detail] });
  },
};
const journal = new Journal(stub);
const request = journal.page("v", [row]);
assert.equal(request, journal.page("v", [row]));
assert.equal((await request)[0].visit.labor[0].name, "Check");
await journal.page("v", [row]);
assert.equal(calls, 1);
await journal.page("other", [row]);
journal.clear();
await journal.page("v", [row]);
assert.equal(calls, 3);
assert.throws(() => journal.page("v", Array(51).fill(row)));

const readingDraft = {
  ...startDraft(),
  kind: "mileage",
  date: day,
  odometer: "0",
};
const readingResult = parseDraft(readingDraft);
assert.deepEqual(readingResult.errors, {});
assert.equal(readingResult.event.paid, null);
for (const odometer of ["", "-2", "2.5"])
  assert.ok(parseDraft({ ...readingDraft, odometer }).errors.odometer);
for (const kind of ["fuel", "mileage"])
  assert.ok(
    parseDraft(
      { ...readingDraft, kind: "expense" },
      { ...readingResult.event, kind },
    ).errors.kind,
  );

import { odometerWarning } from "../src/odometer.ts";
const readingAt = (id, kind, date, odometer_km) => ({
  ...readingResult.event,
  id,
  kind,
  date,
  odometer_km,
});
const priorKm = readingAt("first", "fuel", "2024-02-28", 410);
const sameKm = readingAt("same", "visit", day, 430);
const nextKm = readingAt("next", "mileage", "2024-03-01", 490);
const kmRows = [
  nextKm,
  readingAt("partial", "visit", "2024-02", 980),
  sameKm,
  priorKm,
  readingAt("none", "fuel", "2024-03-02", null),
];
for (const kind of ["mileage", "fuel", "visit"]) {
  const warning = (km) =>
    odometerWarning(readingAt("new", kind, day, km), kmRows);
  assert.match(warning(420), /29 .*430 км/);
  assert.match(warning(491), /1 .*490 км/);
  assert.equal(warning(430), "");
  assert.equal(warning(490), "");
  assert.equal(warning(null), "");
}
const editKm = { ...sameKm, odometer_km: 420 };
assert.equal(odometerWarning(editKm, kmRows), "");
assert.match(odometerWarning(editKm, kmRows, sameKm), /зменшуєте.*430 км/);
assert.match(
  odometerWarning({ ...editKm, date: "2024-03-02" }, kmRows, sameKm),
  /490 км/,
);
assert.equal(
  odometerWarning({ ...editKm, date: "2024-02" }, kmRows, sameKm),
  "",
);
assert.match(
  odometerWarning({ ...editKm, odometer_km: 0 }, kmRows),
  /28 .*410 км/,
);

assert.match(
  odometerWarning({ ...editKm, odometer_km: 380 }, kmRows, sameKm),
  /28 .*410 км/,
);

import { validPlate, validVin, plateValue } from "../src/carIds.ts";
assert.equal(plateValue("вс–1234 ах"), "BC1234AX");
for (const p of ["", "АА 1234 ВК", "ED1234ZA", "T0AA0123", "Т9 АХ 0123", "01-АВ-0001", "27AA1234"])
  assert.ok(validPlate(p), p);
for (const p of ["---", "AA123BK", "AA12345BK", "28AA0001", "T1ЖЖ0000", "AB12AB34"])
  assert.ok(!validPlate(p), p);
assert.ok(validVin("") && validVin("abcde234567891234"));
for (const v of ["ABCDE2345678912345", "ABCDE23456789123", "ABCDE23456789123A", ...["I","O","Q","А"].map(c=>c+"BCDE234567891234")])
  assert.ok(!validVin(v), v);
