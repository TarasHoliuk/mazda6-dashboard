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

await db.exec("reset role");
const migration = await readFile(new URL("../backend/expenses.sql", import.meta.url), "utf8");
await db.exec(migration);
await db.exec(migration);
const item = {
  title: "Приклад", date: "2025-02", category: "Догляд", paid: 25.17,
  status: "Підтверджено", tags: ["Салон"],
};
const linked = { ...item, id: "linked", note:"", source:"", liters:null };
const ledger = { items:[linked], services:[{expense_id:linked.id}], drive:[10] };
await db.query("update auto_ledgers set ledger=$1", [ledger]);
const save = async (changes, expected=null, id=a) =>
  (await db.query("select public.save_expense($1,$2,$3,$4) as item", [b,id,changes,expected])).rows[0].item;
const fails = (call,code) => assert.rejects(call,e=>e.code===code);
await db.exec("set role anon");
await fails(save(item),"42501");
await db.exec("reset role;set role authenticated");
await fails(save(item),"42501"); // foreign user
await db.exec(`set test.owner_id='${a}'`);
await fails(db.exec("update auto_ledgers set ledger='{}'"),"42501");
for (const patch of [{id:a},{owner_id:a},{services:[]},{title:" "},{paid:0},{paid:null},
  {paid:1.234},{date:"yesterday"},{tags:["x","x"]},{tags:[{}]},{status:"other"},
  {category:"Пальне"},{liters:2}]) await fails(save({...item,...patch}),"22023");
await fails(save({...item,date:"2025-02-29"}),"22008");
const created = await save(item);
assert.deepEqual(await save(item),created);
await fails(save({...item,paid:15}),"PT409");
const changed = await save({paid:10},created);
assert.deepEqual(await save({paid:10},created),changed);
await fails(save({title:"stale"},created),"PT409");
await fails(save({paid:12},linked,linked.id),"PT409");
const fuel = await save({...item,category:"Пальне",liters:5.2},null,b);
const original = (await db.query("select ledger from auto_ledgers")).rows[0].ledger;
assert.deepEqual(original,{...ledger,items:[linked,changed,fuel]});
await db.exec(`set test.owner_id='${b}'`);
await fails(save({paid:17},changed),"42501");
console.log("PASS expense RPC, permissions, validation, idempotency, conflict, linked service and ledger preservation");
await db.close();
