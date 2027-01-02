import assert from "node:assert/strict";
import {
  plusMonths,
  assess,
  performed,
  confirmed,
  adviceFor,
  candidatesFor,
  reportFor,
  defaults,
  visitsFor,
} from "../src/care.ts";
const today = "2027-01-02";
const row = (id, date, title, odometer_km = 58000) => ({
  id,
  version: 1,
  date,
  title,
  odometer_km,
  visit: { labor: [] },
  kind: "visit",
  status: "Підтверджено",
  comments: [],
});
const basic = row("a", "2026-01-31", "Заміна моторної оливи");
const gear = row("b", "2026-02-02", "Заміна оливи АКПП");
const rec = row("c", "2026-12-30", "Рекомендована заміна моторної оливи");
const missing = { ...basic, id: "x", status: "На звірку" };
const rows = confirmed(
  [
    basic,
    rec,
    missing,
    gear,
    { ...gear, date: "2028-01-01" },
    { ...gear, date: "2026-02" },
  ],
  today,
);
assert.deepEqual(
  rows.map((x) => x.id),
  ["c", "b", "a"],
);
assert.equal(plusMonths("2024-01-31", 1), "2024-02-29");
assert.equal(plusMonths("2024-02-29", 12), "2025-02-28");
const job = {
  ...defaults().jobs[0],
  km: 10000,
  months: 12,
  warnDays: 30,
  warnKm: 500,
};
const warning = assess(job, rows, today, 61000);
assert.equal(warning.source.id, "a");
assert.equal(warning.atKm, 68000);
assert.equal(warning.days, 29);
assert.equal(warning.level, 1);
assert.equal(
  assess({ ...job, read: warning.key }, rows, today, 61000).unread,
  false,
);
assert.equal(
  assess(
    { ...job, deferredKey: warning.key, later: "2027-01-10" },
    rows,
    today,
    61000,
  ).hidden,
  true,
);
const late = assess(
  { ...job, deferredKey: warning.key, later: "2027-01-10", read: warning.key },
  rows,
  today,
  68001,
);
assert.equal(late.level, 3);
assert.ok(late.unread && !late.hidden);
assert.equal(assess(job, rows, "2027-02-01", 61000).level, 3);
assert.equal(assess(job, rows, today, 68000).level, 2);
assert.equal(assess(job, [rec], today, 90000).level, 0);
assert.equal(assess(defaults().jobs[1], rows, today).source.id, "b");
const linked = {
  ...job,
  id: "custom",
  links: ["a"],
  manualKm: 20000,
  manualDate: "2025-01-01",
};
assert.equal(assess(linked, rows, today).km, 58000);
assert.equal(
  assess(linked, [{ ...basic, odometer_km: 48000 }], today).atKm,
  58000,
);
assert.equal(assess(linked, [], today).atKm, 30000);
assert.equal(
  assess(job, [{ ...basic, odometer_km: null }], today).atKm,
  undefined,
);
assert.equal(
  performed(row("x", today, "Рекомендовано замінити гальмівні диски"), "discs"),
  false,
);
const discs = row("d", "2026-12-31", "Заміна гальмівних дисків");
const fluid = row("f", "2026-06-12", "Заміна гальмівної рідини");
basic.comments = [
  "Рекомендовано замінити гальмівні диски",
  "Звичайний коментар",
];
const history = confirmed([discs, fluid, basic], today);
const care = defaults();
const [note] = adviceFor(history, care);
assert.equal(note.from, "a");
assert.equal(adviceFor(history, care).length, 1);
assert.deepEqual(candidatesFor(note, history), [discs]);
assert.deepEqual(candidatesFor({ ...note, rejected: ["d"] }, history), []);
const resolved = { ...care, advice: [{ ...note, done: "d" }] };
const report = reportFor(history, resolved, today);
assert.deepEqual(report.open, []);
assert.deepEqual(reportFor([basic], resolved, today).open, [note.id]);
assert.deepEqual(
  report.findings.slice(2, 5).map((x) => x[1]),
  ["f", "d", null],
);
assert.equal(
  visitsFor({
    ledger: {
      items: [{ ...basic, visit: null }],
      services: [{ expense_id: "a", service: "test" }],
    },
  })[0].visit.service,
  "test",
);
console.log(
  "PASS maintenance, manual and linked history, dates, snooze, read, urgency, recommendations and condition sources",
);
import { decodeSpec, lookup, schedule } from "../src/specification.ts";
import { forecast } from "../src/care.ts";
const specs = {
  vehicle_name: "Mazda 6",
  engine: "2.5 бензин",
  year: 2016,
  transmission: "6 AT",
};
assert.equal(schedule(specs).length, 4);
assert.match(schedule(specs)[0].source, /m625at/);
assert.match(schedule({ ...specs, engine: "2,0" })[0].source, /m620at/);
for (const unsupported of [
  { engine: "2.5T" },
  { engine: "дизель 2.0" },
  { variant: "Turbo" },
  { transmission: "MT" },
  { year: 2018 },
  { vehicle_name: "Mazda CX-5" },
])
  assert.deepEqual(schedule({ ...specs, ...unsupported }), []);
assert.equal(
  decodeSpec({ DisplacementL: "2.498", TransmissionStyle: "Automatic" }).engine,
  "2.5 л",
);
const nativeFetch = globalThis.fetch;
let calls = 0;
globalThis.fetch = async (url) => {
  calls++;
  assert.match(
    url,
    /^https:\/\/vpic.nhtsa.dot.gov\/api\/vehicles\/DecodeVinValues\//,
  );
  return Response.json({
    Results: [{ ErrorCode: "0", Make: "TEST", ModelYear: "2016" }],
  });
};
await assert.rejects(lookup("XXXX"));
assert.equal(calls, 0);
assert.equal((await lookup("ABCDE234567891234")).year, "2016");
globalThis.fetch = async () =>
  Response.json({ Results: [{ Make: "TEST", ErrorCode: "4" }] });
await assert.rejects(lookup("ABCDE234567891234"));
globalThis.fetch = nativeFetch;
const testCar = {
  ledger: {
    items: [row("a", "2026-11-02", "", 1000), row("b", "2026-12-02", "", 2000)],
  },
};
assert.equal(forecast(testCar, 4000, today), "2027-01-31");
assert.equal(forecast(testCar, 4000, "2027-07-01"), undefined);
assert.equal(
  performed(
    row("x", today, "Заміна моторної оливи та масляного фільтра"),
    "basic",
  ),
  true,
);
assert.equal(
  performed(row("x", today, "Заміна фільтра оливи"), "basic"),
  false,
);
console.log(
  "PASS estimate, vehicle-specific source matching, VIN lookup failure and partial results",
);
