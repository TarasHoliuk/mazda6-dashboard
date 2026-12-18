import postgres from "npm:postgres@3.4.7";
import { csv } from "../../../src/csv.ts";
import { googleDrive, tokens } from "./google.ts";
const env = (k: string) => Deno.env.get(k) || "";
const sql = postgres(env("SUPABASE_DB_URL"), {
  max: 2,
  prepare: false,
  idle_timeout: 10,
  connect_timeout: 8,
  onnotice: () => {},
});
const redirect_uri = "https://tarasholiuk.github.io/mazda6-dashboard/";
const headers = {
  "Access-Control-Allow-Origin": new URL(redirect_uri).origin,
  "Access-Control-Allow-Headers":
    "authorization,apikey,content-type,x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};
const response = (data: unknown, status = 200) =>
  Response.json(data, { status, headers });
const provider = "google-drive";
const google = env("DRIVE_CLIENT_ID"),
  secret = env("DRIVE_CLIENT_SECRET");
async function hash(input: string) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(input),
  );
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}
async function run() {
  if (!google || !secret) throw Error();
  const jobs =
    await sql`select owner_id from autostat_private.due_exports where provider=${provider} order by owner_id limit 5`;
  for (const job of jobs) {
    const owner = job.owner_id;
    const [claim] =
      await sql`update autostat_private.cloud_exports set attempted=clock_timestamp(),failed=true where owner_id=${owner} and provider=${provider} and (attempted is null or attempted<now()-interval '9 minutes') returning attempted::text as stamp`;
    if (!claim) continue;
    try {
      await sql.begin(async (tx) => {
        const [grant] =
          await tx`select extensions.pgp_sym_decrypt(encrypted_token,(select decrypted_secret from vault.decrypted_secrets where name='vidmitka_cipher')) as token from autostat_private.cloud_exports where owner_id=${owner} and provider=${provider} and attempted=${claim.stamp} for update`;
        if (!grant) return;
        const cars =
          await tx`select * from autostat_private.snapshot(${owner})`;
        if (cars.length) {
          const token = await tokens(google, secret, {
            grant_type: "refresh_token",
            refresh_token: grant.token,
          });
          const target = googleDrive(
            token.access_token,
            await hash("vidmitka:" + owner),
          );
          for (const car of cars)
            await target.write(car.id, car.label, csv(car.items));
        }
        await tx`update autostat_private.cloud_exports set last_success=now(),file_count=${cars.length},failed=false where owner_id=${owner} and provider=${provider}`;
      });
    } catch {
      /* the failed claim is retryable; never log provider payloads */
    }
  }
}
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers });
  if (req.method !== "POST") return response({}, 405);
  try {
    const body = await req.json();
    if (body.action === "run") {
      if (!req.headers.get("X-Job-Key")) return response({}, 403);
      const [ok] =
        await sql`select 1 from vault.decrypted_secrets where name='vidmitka_cron' and decrypted_secret=${req.headers.get("X-Job-Key")}`;
      if (!ok) return response({}, 403);
      await run();
      return response({});
    }
    const authorization = req.headers.get("authorization");
    if (!authorization) return response({}, 401);
    const auth = await fetch(env("SUPABASE_URL") + "/auth/v1/user", {
      headers: { authorization, apikey: env("SUPABASE_ANON_KEY") },
    });
    if (!auth.ok) return response({}, 401);
    const owner = (await auth.json()).id;
    if (!owner) return response({}, 401);
    if (body.action === "connect" && google && secret) {
      const result = await tokens(google, secret, {
        grant_type: "authorization_code",
        code: body.code,
        code_verifier: body.verifier,
        redirect_uri,
      });
      if (!result.refresh_token) throw Error();
      await sql`insert into autostat_private.cloud_exports(owner_id,provider,encrypted_token)
     values(${owner},${provider},extensions.pgp_sym_encrypt(${result.refresh_token},(select decrypted_secret from vault.decrypted_secrets where name='vidmitka_cipher')))`;
    } else if (body.action === "disconnect")
      await sql`delete from autostat_private.cloud_exports where owner_id=${owner} and provider=${provider}`;
    else if (body.action !== "status") return response({}, 400);
    const [row] =
      await sql`select last_success as last,file_count as count,failed from autostat_private.cloud_exports where owner_id=${owner} and provider=${provider}`;
    return response({
      enabled: !!row,
      ...row,
      clientId: secret ? google : "",
    });
  } catch {
    return response({ error: "integration_failed" }, 400);
  }
});
