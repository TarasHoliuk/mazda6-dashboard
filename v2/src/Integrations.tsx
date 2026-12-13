import { useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  Alert,
  Button,
  IconButton,
  Stack,
  Tooltip,
  Typography,
} from "@mui/material";

type Status = {
  enabled: boolean;
  chatReady?: boolean;
  linked?: boolean;
  clientId?: string;
  last?: string;
  failed?: boolean;
  count?: number;
};
const key = "vidmitka.integration.pending";
const random = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
const redirect = () => new URL("./", location.href).href;

async function call(client: SupabaseClient, action: string, extra = {}) {
  const { data, error } = await client.functions.invoke<Status>("drive-sync", {
    body: { action, ...extra },
  });
  if (error || !data || typeof data.enabled !== "boolean")
    throw new Error("drive");
  return data;
}
async function connect(owner: string, clientId: string) {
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
  const pending = JSON.parse(sessionStorage.getItem(key) || "null");
  sessionStorage.removeItem(key);
  const code = params.get("code");
  if (
    !code ||
    params.has("error") ||
    params.getAll("code").length !== 1 ||
    params.getAll("state").length !== 1 ||
    !pending ||
    pending.owner !== owner ||
    pending.state !== params.get("state") ||
    Date.now() - pending.at > 600000
  )
    throw new Error("drive");
  if (pending.state.startsWith("chat-")) {
    await call(client, "chat-finish", {
      code,
      state: pending.state,
      browser: pending.browser,
    });
    return;
  }
  await call(client, "connect", { code, verifier: pending.verifier });
}

export default function Integrations({
  client,
  owner,
}: {
  client: SupabaseClient | null;
  owner: string;
}) {
  const [status, setStatus] = useState<Status>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!client) return;
    let current = true;
    call(client, "status")
      .then((s) => {
        if (current) setStatus(s);
      })
      .catch(() => {
        if (current) setError("Не вдалося перевірити стан синхронізації.");
      });
    return () => {
      current = false;
    };
  }, [client, owner]);
  async function chat() {
    if (!client || busy) return;
    setBusy(true);
    setError("");
    try {
      if (status?.linked) {
        setStatus(await call(client, "chat-disconnect"));
        return;
      }
      const { data, error } = await client.functions.invoke("drive-sync", {
        body: { action: "chat-start" },
      });
      if (
        error ||
        !data?.browser ||
        !data.state?.startsWith("chat-") ||
        new URL(data.url).origin !== "https://auth.openai.com"
      )
        throw Error();
      sessionStorage.setItem(
        key,
        JSON.stringify({
          state: data.state,
          browser: data.browser,
          owner,
          at: Date.now(),
        }),
      );
      location.assign(data.url);
    } catch {
      setError("Не вдалося оновити прив’язку ChatGPT.");
    } finally {
      setBusy(false);
    }
  }
  async function change() {
    if (!client || busy) return;
    setBusy(true);
    setError("");
    try {
      if (status && !status.enabled && status.clientId)
        return await connect(owner, status.clientId);
      setStatus(await call(client, status?.enabled ? "disconnect" : "status"));
    } catch {
      setError("Не вдалося оновити налаштування. Спробуйте ще раз.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Stack spacing={1.2}>
      <Stack direction="row" alignItems="center" spacing={0.5}>
        <Typography component="h3" variant="h6">
          Google Drive
        </Typography>
        <Tooltip
          enterDelay={100}
          enterTouchDelay={0}
          title="Щодня о 23:00 за київським часом, навіть якщо сайт закритий. Попередні файли неактивних авто залишаються на диску."
        >
          <IconButton
            size="small"
            aria-label="Розклад синхронізації"
            sx={{ width: 30, height: 30, fontSize: 16, fontWeight: 700 }}
          >
            ?
          </IconButton>
        </Tooltip>
      </Stack>
      <Typography variant="body2" color="text.secondary">
        Щовечора о 23:00 за Києвом оновлюємо окремий CSV для кожного активного
        авто в папці «Відмітка». Зміни на диску не потрапляють до журналу.
      </Typography>
      {!client ? (
        <Typography>Доступно після входу.</Typography>
      ) : status?.enabled ? (
        <>
          <Typography fontWeight={700}>Синхронізацію ввімкнено</Typography>
          <Typography variant="body2">
            {status.last
              ? "Остання успішна синхронізація — " +
                new Date(status.last).toLocaleString("uk-UA", {
                  dateStyle: "medium",
                  timeStyle: "short",
                  timeZone: "Europe/Kyiv",
                }) +
                " (Київ). Файлів — " +
                status.count
              : "Успішних синхронізацій ще немає."}
          </Typography>
          {status.failed && (
            <Alert severity="warning">
              Остання спроба не вдалася. Перевірте доступ до Google Drive. Щоб
              надати його повторно, вимкніть і ввімкніть синхронізацію.
            </Alert>
          )}
          <Typography variant="caption">
            Вимкнення видаляє збережений ключ доступу. Файли на диску
            залишаться.
          </Typography>
        </>
      ) : status && !status.clientId ? (
        <Typography variant="body2">
          Синхронізацію вимкнено. Потрібне налаштування Google Drive
          адміністратором.
        </Typography>
      ) : status ? (
        <Typography variant="body2">
          Під час увімкнення Google попросить дозвіл на роботу з файлами
          застосунку. Виберіть свій особистий диск.
        </Typography>
      ) : (
        !error && <Typography>Перевіряємо стан…</Typography>
      )}
      {error && <Alert severity="warning">{error}</Alert>}
      {client && (status?.enabled || status?.clientId || error) && (
        <Button variant="outlined" disabled={busy} onClick={change}>
          {status?.enabled
            ? "Вимкнути синхронізацію"
            : status?.clientId
              ? "Увімкнути синхронізацію"
              : "Повторити перевірку"}
        </Button>
      )}
      <Typography component="h3" variant="h6" sx={{ pt: 2 }}>
        ChatGPT
      </Typography>
      <Typography variant="body2" color="text.secondary">
        Прив’язка підтверджує особу. Вона не передає записи, фото або виписки й
        не надає доступу до ваших чатів.
      </Typography>
      {status?.linked ? (
        <>
          <Typography>Акаунт ChatGPT прив’язано</Typography>
          <Button variant="outlined" disabled={busy} onClick={chat}>
            Від’єднати ChatGPT
          </Button>
        </>
      ) : status?.chatReady ? (
        <Button
          data-oai-siwc-button=""
          variant="outlined"
          disabled={busy}
          onClick={chat}
        >
          Continue with ChatGPT
        </Button>
      ) : (
        <Typography variant="body2">
          {!client
            ? "Доступно лише в особистому профілі."
            : status
              ? "Прив’язка очікує на реєстрацію застосунку в OpenAI."
              : "Перевірка доступності…"}
        </Typography>
      )}
    </Stack>
  );
}
