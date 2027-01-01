import postgres from "npm:postgres@3.4.7";
import { driveHandler } from "./handler.ts";
const env = (k: string) => Deno.env.get(k) || "";
const sql = postgres(env("SUPABASE_DB_URL"), {
  max: 2,
  prepare: false,
  idle_timeout: 10,
  connect_timeout: 8,
  onnotice: () => {},
});

Deno.serve(driveHandler(sql, env));
