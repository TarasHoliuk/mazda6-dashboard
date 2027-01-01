import type { SupabaseClient } from "@supabase/supabase-js";

export type Status = {
  enabled: boolean;
  clientId?: string;
  last?: string | null;
  busy?: boolean;
  pending?: boolean;
  failed?: boolean;
  count?: number | null;
};
const key = "vidmitka.integration.pending";
const random = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
const redirect = () => new URL("./", location.href).href;

export async function call(client: SupabaseClient, action: string, extra = {}) {
  const { data, error } = await client.functions.invoke<Status>("drive-sync", {
    body: { action, ...extra },
  });
  if (error || !data || typeof data.enabled !== "boolean")
    throw new Error("drive");
  return data;
}
export async function connect(owner: string, clientId: string) {
  const verifier = random(),
    state = "drive-" + random();
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier),
  );
  const challenge = btoa(String.fromCharCode(...new Uint8Array(hash)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirect(),
    response_type: "code",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    access_type: "offline",
    prompt: "consent select_account",
    scope: "https://www.googleapis.com/auth/drive.file",
  });
  sessionStorage.setItem(
    key,
    JSON.stringify({ state, owner, verifier, at: Date.now() }),
  );
  location.assign("https://accounts.google.com/o/oauth2/v2/auth?" + params);
}

export async function finishIntegration(
  client: SupabaseClient,
  owner: string,
  params: URLSearchParams,
) {
  const raw = sessionStorage.getItem(key);
  sessionStorage.removeItem(key);
  const pending = JSON.parse(raw || "null");
  const code = params.get("code");
  if (
    !code ||
    params.has("error") ||
    params.getAll("code").length !== 1 ||
    params.getAll("state").length !== 1 ||
    !pending ||
    pending.owner !== owner ||
    pending.state !== params.get("state") ||
    !Number.isFinite(pending.at) ||
    pending.at > Date.now() ||
    !/^[a-f0-9]{64}$/.test(pending.verifier) ||
    Date.now() - pending.at > 600000
  )
    throw new Error("drive");
  await call(client, "connect", { code, verifier: pending.verifier });
}
