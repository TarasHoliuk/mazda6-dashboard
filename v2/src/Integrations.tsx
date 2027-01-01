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

import { call, connect, type Status } from "./drive";

export default function Integrations({
  client,
  owner,
}: {
  client: SupabaseClient | null;
  owner: string;
}) {
  const [status, setStatus] = useState<Status>();
  const [busy, setBusy] = useState("");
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
  async function change(action: "connect" | "sync" | "disconnect" | "status") {
    if (!client || busy) return;
    setBusy(action);
    setError("");
    try {
      if (action === "connect" && status?.clientId)
        return await connect(owner, status.clientId);
      setStatus(await call(client, action));
    } catch {
      setError(
        "Не вдалося підтвердити результат. Перевірте з’єднання й оновіть стан.",
      );
    } finally {
      setBusy("");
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
          title="Зміни копіюються навіть із закритою вкладкою. Щодня о 23:00 за Києвом перевіряємо, чи потрібна резервна копія. Файли неактивних авто залишаються на диску."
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
        Після підключення створимо в папці «Відмітка» окремий CSV для кожного
        активного авто. Автоматично оновлюємо копію після збереження змін у
        журналі. Зміни з диска до журналу не потрапляють.
      </Typography>
      {!client ? (
        <Typography>Доступно після входу.</Typography>
      ) : status?.enabled ? (
        <>
          <Typography fontWeight={700}>Синхронізацію ввімкнено</Typography>
          <Typography variant="body2" role="status">
            {status.last && status.count === 0
              ? "Під час останньої перевірки не було активних авто. Файли не змінено."
              : status.last
                ? "Остання успішна копія — " +
                  new Date(status.last).toLocaleString("uk-UA", {
                    dateStyle: "medium",
                    timeStyle: "short",
                    timeZone: "Europe/Kyiv",
                  }) +
                  " (Київ). Файлів — " +
                  status.count
                : "Успішних копій ще немає."}
          </Typography>
          {status.pending && !status.failed && !status.busy && (
            <Alert severity="info">
              Зміни в черзі. Копію оновимо автоматично.
            </Alert>
          )}
          {status.busy ? (
            <Alert severity="info">
              Копіювання вже триває. Оновіть стан за хвилину.
            </Alert>
          ) : (
            status.failed && (
              <Alert severity="warning">
                Не вдалося оновити всі файли. Повторимо автоматично приблизно
                через 10 хвилин. Переконайтеся, що папка «Відмітка» та CSV
                приватні, і повторіть спробу. Якщо доступ відкликано, відключіть
                Google Drive та підключіть знову.
              </Alert>
            )
          )}
          {status.clientId && !status.busy && (
            <Button
              variant="contained"
              disabled={!!busy}
              onClick={() => change("sync")}
            >
              {busy === "sync"
                ? "Копіюємо…"
                : status.failed
                  ? "Повторити копіювання"
                  : status.count
                    ? "Оновити копію зараз"
                    : "Створити копію зараз"}
            </Button>
          )}
          <Typography variant="caption">
            Відключення видалить збережений ключ доступу. Файли на диску
            залишаться.
          </Typography>
          <Button
            variant="outlined"
            disabled={!!busy}
            onClick={() => change("disconnect")}
          >
            {busy === "disconnect" ? "Відключаємо…" : "Відключити Google Drive"}
          </Button>
        </>
      ) : status?.clientId ? (
        <>
          <Typography variant="body2">
            Виберіть особистий диск і надайте «Відмітці» дозвіл працювати з
            файлами застосунку.
          </Typography>
          <Button
            variant="contained"
            disabled={!!busy}
            onClick={() => change("connect")}
          >
            Підключити Google Drive
          </Button>
        </>
      ) : (
        !status && !error && <Typography>Перевіряємо стан…</Typography>
      )}
      {status && !status.clientId && (
        <Alert severity="info">
          Копіювання недоступне. Адміністратору потрібно налаштувати Google
          Drive.
        </Alert>
      )}
      {error && <Alert severity="warning">{error}</Alert>}
      {client &&
        (error ||
          status?.busy ||
          status?.pending ||
          status?.failed ||
          (status && !status.clientId)) && (
          <Button
            variant="outlined"
            disabled={!!busy}
            onClick={() => change("status")}
          >
            {busy === "status" ? "Перевіряємо…" : "Оновити стан"}
          </Button>
        )}
    </Stack>
  );
}
