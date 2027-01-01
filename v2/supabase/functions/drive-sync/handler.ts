import type postgres from "npm:postgres@3.4.7";
import { csv } from "../../../src/csv.ts";
import { googleDrive, tokens } from "./google.ts";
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

export function driveHandler(sql: postgres.Sql, env: (key: string) => string) {
  const google = env("DRIVE_CLIENT_ID"),
    secret = env("DRIVE_CLIENT_SECRET");

  // Serialize writes per owner with disconnect and with the scheduled job.
  // Persist the grant before attempting any uploads so a failure is retryable.
  async function copy(owner: string, scheduled = false) {
    return await sql.begin(async (tx) => {
      const [grant] = await tx`
        select extensions.pgp_sym_decrypt(encrypted_token,
          (select decrypted_secret from vault.decrypted_secrets where name='vidmitka_cipher')) as token
        from autostat_private.cloud_exports
        where owner_id=${owner} and provider=${provider}
        for no key update skip locked`;
      if (!grant) return "busy";
      if (scheduled) {
        const [due] = await tx`select 1 from autostat_private.due_exports
          where owner_id=${owner} and provider=${provider}`;
        if (!due) return;
      }
      // A write racing with the snapshot must leave its own ticket behind.
      const [pending] =
        await tx`select ticket from autostat_private.drive_pending where owner_id=${owner}`;
      const cars = await tx`select * from autostat_private.snapshot(${owner})`;
      try {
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
      } catch {
        // Keep the last complete copy's timestamp and count on partial failure.
        await tx`update autostat_private.cloud_exports
          set attempted=clock_timestamp(), failed=true
          where owner_id=${owner} and provider=${provider}`;
        return "failed";
      }
      await tx`update autostat_private.cloud_exports
        set last_success=clock_timestamp(), attempted=clock_timestamp(),
            file_count=${cars.length}, failed=false
        where owner_id=${owner} and provider=${provider}`;
      if (pending)
        await tx`delete from autostat_private.drive_pending
        where owner_id=${owner} and ticket=${pending.ticket}`;
    });
  }

  return async (req: Request) => {
    if (req.method === "OPTIONS") return new Response(null, { headers });
    if (req.method !== "POST") return response({}, 405);
    try {
      const body = await req.json();
      if (body.action === "run") {
        const jobKey = req.headers.get("X-Job-Key");
        if (!jobKey) return response({}, 403);
        const [ok] = await sql`select 1 from vault.decrypted_secrets
          where name='vidmitka_cron' and decrypted_secret=${jobKey}`;
        if (!ok) return response({}, 403);
        if (!google || !secret) return response({}, 503);
        const jobs = await sql`select owner_id from autostat_private.due_exports
          where provider=${provider} order by priority, owner_id limit 5`;
        let error = false;
        for (const job of jobs) {
          try {
            await copy(job.owner_id, true);
          } catch {
            error = true;
          }
        }
        return response({}, error ? 500 : 200);
      }
      const authorization = req.headers.get("authorization");
      if (!authorization) return response({}, 401);
      const auth = await fetch(env("SUPABASE_URL") + "/auth/v1/user", {
        headers: { authorization, apikey: env("SUPABASE_ANON_KEY") },
        signal: AbortSignal.timeout(10000),
      });
      if (!auth.ok) return response({}, 401);
      const owner = (await auth.json()).id;
      if (!owner) return response({}, 401);

      let busy = false;
      if (body.action === "connect" || body.action === "sync") {
        if (!google || !secret) return response({}, 503);
        if (body.action === "connect") {
          if (
            typeof body.code !== "string" ||
            !body.code ||
            typeof body.verifier !== "string" ||
            !/^[a-f0-9]{64}$/.test(body.verifier)
          )
            return response({}, 400);
          const result = await tokens(google, secret, {
            grant_type: "authorization_code",
            code: body.code,
            code_verifier: body.verifier,
            redirect_uri,
          });
          if (!result.refresh_token) throw Error();
          await sql`insert into autostat_private.cloud_exports(owner_id,provider,encrypted_token)
            values(${owner},${provider},extensions.pgp_sym_encrypt(${result.refresh_token},
              (select decrypted_secret from vault.decrypted_secrets where name='vidmitka_cipher')))`;
        }
        busy = (await copy(owner)) === "busy";
      } else if (body.action === "disconnect")
        await sql`delete from autostat_private.cloud_exports where owner_id=${owner} and provider=${provider}`;
      else if (body.action !== "status") return response({}, 400);
      const [row] =
        await sql`select last_success as last,file_count as count,failed,
          exists(select from autostat_private.drive_pending where owner_id=${owner}) as pending
        from autostat_private.cloud_exports where owner_id=${owner} and provider=${provider}`;
      return response({
        enabled: !!row,
        ...row,
        busy: !!row && busy,
        clientId: secret ? google : "",
      });
    } catch {
      return response({ error: "integration_failed" }, 400);
    }
  };
}
