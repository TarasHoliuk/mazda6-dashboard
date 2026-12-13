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
