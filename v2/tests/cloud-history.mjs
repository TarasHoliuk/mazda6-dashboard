import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import assert from "node:assert/strict";
const db = new PGlite();
const owner = crypto.randomUUID(),
  car = crypto.randomUUID(),
  id = crypto.randomUUID();
await db.exec(`create role anon;create role authenticated;create schema auth;create schema autostat_private;
create function auth.uid() returns uuid language sql as $$select current_setting('test.uid')::uuid$$;
create table public.vehicles(owner_id uuid,vehicle_id uuid,active boolean,primary key(owner_id,vehicle_id));
insert into public.vehicles values ('${owner}','${car}',true);set test.uid='${owner}';`);
const sql = fs.readFileSync(
  new URL("../backend/v16.sql", import.meta.url),
  "utf8",
);
console.log((await db.exec(sql)).at(-1).rows);
await db.exec("set role authenticated");
const sync = async (changes = [], since = "") =>
  (
    await db.query("select public.chat_history($1,$2,$3) as data", [
      car,
      JSON.stringify(changes),
      since,
    ])
  ).rows[0].data;
const one = { id: crypto.randomUUID(), time: 1, text: "Перший" },
  two = { id: crypto.randomUUID(), time: 2, text: "Другий" };
await sync([{ id, turns: [one] }]);
const a = await sync([{ id, turns: [two] }]);
assert.equal(a.threads[0].turns.length, 2);
assert.equal((await sync([], a.stamp)).threads, undefined);
await sync([{ id, turns: [{ ...one, answer: "OK", updated: 3 }] }]);
assert.equal(
  (await sync([{ id, turns: [one] }])).threads[0].turns[0].answer,
  "OK",
);
await sync([{ id, remove: true }]);
assert.equal((await sync([{ id, turns: [one] }])).threads.length, 0);
await db.exec("set test.uid='" + crypto.randomUUID() + "'");
await assert.rejects(sync());
await db.exec("reset role;set role anon");
await assert.rejects(sync());
console.log("PASS");
await db.close();
