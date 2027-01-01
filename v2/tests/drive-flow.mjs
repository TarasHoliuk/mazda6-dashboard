import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { connect, finishIntegration } from "../src/drive.ts";
import { driveHandler } from "../supabase/functions/drive-sync/handler.ts";
import { scope } from "../supabase/functions/drive-sync/google.ts";

const alice = randomUUID(),
  bob = randomUUID();
const redirect = "https://tarasholiuk.github.io/mazda6-dashboard/";
let pending, target, grant;
globalThis.location = {
  href: redirect + "#profile",
  assign: (url) => (target = new URL(url)),
};
globalThis.sessionStorage = {
  setItem: (_, value) => (pending = value),
  getItem: () => pending,
  removeItem: () => (pending = null),
};
const client = {
  functions: {
    invoke: async (_, { body }) => {
      grant = body;
      return { data: { enabled: true } };
    },
  },
};
async function start() {
  await connect(alice, "demo");
  const { state, verifier } = JSON.parse(pending);
  assert.equal(target.origin, "https://accounts.google.com");
  const params = target.searchParams;
  assert.equal(params.get("redirect_uri"), redirect);
  assert.equal(params.get("scope"), scope);
  assert.equal(params.get("access_type"), "offline");
  assert.equal(params.get("state"), state);
  assert.equal(
    params.get("code_challenge"),
    createHash("sha256").update(verifier).digest("base64url"),
  );
  return new URLSearchParams({ code: "valid", state });
}
for (const change of [
  (p) => p.set("state", "other"),
  (p) => p.append("code", "extra"),
  (p) => p.append("state", "other"),
  (p) => p.set("error", "denied"),
  () =>
    (pending = JSON.stringify({
      ...JSON.parse(pending),
      at: Date.now() - 700000,
    })),
]) {
  const params = await start();
  change(params);
  await assert.rejects(finishIntegration(client, alice, params));
  assert.equal(pending, null);
}
await assert.rejects(finishIntegration(client, bob, await start()));
assert.equal(grant, undefined);
const valid = await start();
await finishIntegration(client, alice, valid);
await assert.rejects(finishIntegration(client, alice, valid));

const db = new PGlite({ extensions: { pgcrypto } });
const migration = await readFile(
  new URL("../backend/v10.sql", import.meta.url),
  "utf8",
);
await db.exec(`
  create role anon; create role authenticated;
  create schema auth; create table auth.users(id uuid primary key);
  insert into auth.users values ('${alice}'),('${bob}');
  create schema vault; create table vault.decrypted_secrets(name text,decrypted_secret text);
  insert into vault.decrypted_secrets values ('vidmitka_cipher','test cipher'),('vidmitka_cron','job');
  create schema extensions; create extension pgcrypto with schema extensions;
  create schema autostat_private;
  ${migration.slice(migration.indexOf("create table autostat_private.cloud_exports"), migration.indexOf("-- Dedicated"))}
  create table cars(owner_id uuid, id uuid default gen_random_uuid(), label text);
  insert into cars(owner_id,label) values ('${alice}','A1'),('${alice}','A2'),('${bob}','B1');
  create function autostat_private.snapshot(uid uuid) returns table(id uuid,label text,items json)
    language sql as $$select id,label,json_build_array(json_build_object('title',label,'tags','[]'::json,'comments','[]'::json,'parts','[]'::json,'kind','expense'))
    from cars where owner_id=uid order by label$$;
  create table public.expenses(owner_id uuid, title text);
  create table public.vehicles(owner_id uuid, vehicle_name text, active boolean);
  create view autostat_private.due_exports as select owner_id,provider from autostat_private.cloud_exports where failed;
  ${(await readFile(new URL("../backend/v17.sql", import.meta.url), "utf8")).split("-- Keep the existing")[0]}
  commit;
`);
function query(conn) {
  return async (parts, ...values) =>
    (
      await conn.query(
        parts.reduce((s, v, i) => s + "$" + i + v),
        values,
      )
    ).rows;
}
const sql = query(db);
sql.begin = (fn) => db.transaction((tx) => fn(query(tx)));
const env = {
  DRIVE_CLIENT_ID: "demo",
  DRIVE_CLIENT_SECRET: "private",
  SUPABASE_URL: "https://auth.example",
};
const handler = driveHandler(sql, (k) => env[k]);
const files = new Map(),
  writes = [];
let fail;
globalThis.fetch = async (url, { headers, body, method }) => {
  if (url === env.SUPABASE_URL + "/auth/v1/user")
    return [alice, bob].includes(headers.authorization)
      ? Response.json({ id: headers.authorization })
      : new Response(null, { status: 401 });
  if (url === "https://oauth2.googleapis.com/token") {
    if (body.get("grant_type") === "authorization_code") {
      assert.equal(body.get("redirect_uri"), redirect);
      return Response.json({
        access_token: "access",
        scope: body.get("code") === "denied" ? "profile" : scope,
        refresh_token: body.get("code") === "missing" ? null : "test-refresh",
      });
    }
    assert.equal(body.get("refresh_token"), "test-refresh");
    return Response.json({ access_token: "access", scope });
  }
  // Both owners even share a synthetic Drive. Only appProperties distinguish the copies.
  assert.equal(headers.Authorization, "Bearer access");
  if (!method) {
    const key = new URL(url).searchParams.get("q").match(/value='([^']+)'/)[1];
    return Response.json({ files: files.has(key) ? [files.get(key)] : [] });
  }
  const upload = url.includes("/upload/");
  const meta = JSON.parse(upload ? body.split("\r\n")[3] : body);
  if (upload && meta.name.startsWith(fail))
    return new Response("private failure", { status: 503 });
  if (upload) writes.push({ method, body });
  if (method === "PATCH")
    return Response.json({ id: url.split("/").at(-1).split("?")[0] });
  const file = { id: randomUUID(), shared: false, ownedByMe: true };
  files.set(meta.appProperties.vidmitka, file);
  return Response.json(file);
};
async function call(owner, action, expected = 200, jobKey) {
  const res = await handler(
    new Request("https://example.test", {
      method: "POST",
      headers: {
        ...(owner ? { authorization: owner } : {}),
        ...(jobKey ? { "X-Job-Key": jobKey } : {}),
      },
      body: JSON.stringify({
        owner: bob,
        ...(typeof action === "string" ? { action } : action),
      }),
    }),
  );
  assert.equal(res.status, expected);
  const data = await res.json();
  assert.doesNotMatch(
    JSON.stringify(data),
    /private|test-refresh|access_token/,
  );
  return data;
}
try {
  await call(null, "sync", 401);
  await call("invalid", "status", 401);
  await call(alice, "run", 403);
  await call(null, "run", 403, "wrong");
  for (const code of ["denied", "missing"])
    await call(alice, { ...grant, code }, 400);
  assert.equal((await call(alice, "status")).enabled, false);
  fail = "A2";
  const first = await call(alice, grant);
  assert.ok(first.enabled && first.failed && !first.last);
  assert.equal(writes.length, 1);
  assert.equal((await call(bob, "status")).enabled, false);
  assert.equal((await call(bob, "sync")).enabled, false);
  fail = null;
  const saved = await call(alice, "sync");
  assert.ok(saved.last && saved.count === 2 && !saved.failed);
  assert.deepEqual(
    writes.map((w) => w.method),
    ["POST", "PATCH", "POST"],
  );
  assert.ok(writes.every((w) => !w.body.includes("B1-")));
  const other = await call(bob, grant);
  assert.equal(other.count, 1);
  assert.equal(files.size, 5);
  assert.ok(writes.at(-1).body.includes('"B1"'));
  fail = "A2";
  assert.ok((await call(alice, "sync")).failed);
  const failed = await call(alice, "status");
  assert.equal(failed.last, saved.last);
  assert.equal(failed.count, 2);
  fail = null;
  await call(null, "run", 200, "job");
  assert.equal((await call(alice, "status")).failed, true);
  await sql`update autostat_private.cloud_exports set attempted=now()-interval '10 minutes' where owner_id=${alice}`;
  await call(null, "run", 200, "job");
  assert.equal((await call(alice, "status")).failed, false);
  await sql`insert into public.expenses select ${alice}::uuid,'import' from generate_series(1,100)`;
  const ticket = async () =>
    (
      await sql`select ticket from autostat_private.drive_pending where owner_id=${alice}`
    )[0]?.ticket;
  const firstTicket = await ticket();
  assert.ok(firstTicket);
  assert.equal(
    (await sql`select * from autostat_private.drive_pending`).length,
    1,
  );
  await sql`update public.expenses set title='edit'`;
  assert.notEqual(await ticket(), firstTicket);
  await sql`delete from public.expenses`;
  await sql`update cars set label='Newest' where label='A1'`;
  const before = writes.length;
  await call(null, "run", 200, "job");
  assert.equal(writes.length, before);
  assert.equal((await call(alice, "status")).pending, true);
  assert.equal((await call(bob, "status")).pending, false);
  await sql`update autostat_private.drive_pending set ready_at=now()-interval '1 minute'`;
  await call(null, "run", 200, "job");
  assert.equal(writes.length, before + 2);
  assert.equal(writes.at(-1).method, "PATCH");
  assert.ok(writes.at(-1).body.includes("Newest"));
  assert.equal(await ticket(), undefined);
  await sql`insert into public.vehicles values(${alice},'test',true)`;
  const starting = await ticket();
  await sql`update public.vehicles set active=false`;
  await sql`delete from autostat_private.drive_pending where ticket=${starting}`;
  assert.ok(await ticket());
  assert.equal((await call(alice, "disconnect")).enabled, false);
  assert.equal(await ticket(), undefined);
  assert.equal((await call(alice, "sync")).enabled, false);
  assert.equal((await call(bob, "status")).last, other.last);
  assert.equal(files.size, 5);
  assert.equal(
    (await sql`select * from autostat_private.cloud_exports`).length,
    1,
  );
  console.log(
    "PASS Drive PKCE, owner isolation, first copy, partial failure, retry, cron and disconnect",
  );
} finally {
  await db.close();
}
