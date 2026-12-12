import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
const db = new PGlite();
await db.exec(
  "create role anon;create role authenticated;create schema auth;grant usage on schema auth to authenticated;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$select current_setting('test.owner_id')::uuid$$;",
);
await db.exec(
  await readFile(new URL("../backend/schema.sql", import.meta.url), "utf8"),
);
const a = "00000000-0000-4000-8000-000000000001",
  b = "00000000-0000-4000-8000-000000000002";
await db.exec(
  `insert into auth.users values ('${a}'),('${b}');insert into auto_ledgers values ('${a}','${b}','Example','{}');set role anon;`,
);
await assert.rejects(
  () => db.query("select * from auto_ledgers"),
  (e) => e.code === "42501",
);
await db.exec(`reset role;set role authenticated;set test.owner_id='${a}'`);
assert.equal((await db.query("select * from auto_ledgers")).rows.length, 1);
await db.exec(`set test.owner_id='${b}'`);
assert.equal((await db.query("select * from auto_ledgers")).rows.length, 0);
await assert.rejects(
  () => db.query("update auto_ledgers set vehicle_name=vehicle_name"),
  (e) => e.code === "42501",
);
console.log("PASS guest, owner, foreign, client write");
await db.close();
