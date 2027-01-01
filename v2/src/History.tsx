import type { SupabaseClient } from "@supabase/supabase-js";
import { useState, useEffect, useRef } from "react";
import {
  Button,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Stack,
  Typography,
  LinearProgress,
  IconButton,
  Alert,
} from "@mui/material";
import { History, SquarePen, Trash2 } from "lucide-react";
import type { Turn, Thread } from "./conversation";
const blank = (): Thread => ({ id: crypto.randomUUID(), turns: [] });
type Change = Thread | { id: string; remove: true };
function restore(key: string) {
  const pending: Change[] = [];
  let selected = "";
  try {
    for (const store of [sessionStorage, localStorage]) {
      const threads: Thread[] = JSON.parse(store.getItem(key) || "[]");
      for (const t of threads) {
        if (t.turns?.length) {
          pending.push(t);
          selected ||= t.id;
        }
      }
    }
    pending.push(
      ...JSON.parse(sessionStorage.getItem(key + ".outbox") || "[]"),
    );
    selected = sessionStorage.getItem(key + ".selected") || selected;
  } catch {}
  return {
    pending,
    selected,
    stamp: "",
    running: false,
    ready: false,
    live: false,
    importing: pending.length > 0,
  };
}
export function useHistory(
  owner: string,
  vehicle: string,
  client: SupabaseClient,
  active: boolean,
) {
  const key = "vm.chat.v1." + owner + "." + vehicle;
  const [sync] = useState(() => restore(key));
  const [threads, set] = useState<Thread[]>(() => [blank()]);
  const current = threads[0];
  const [status, mark] = useState<"loading" | "saving" | "error" | "ok">(
    "loading",
  );
  const opened = useRef(false);
  function persist() {
    try {
      if (sync.pending.length)
        sessionStorage.setItem(key + ".outbox", JSON.stringify(sync.pending));
      else sessionStorage.removeItem(key + ".outbox");
    } catch {}
  }
  async function flush() {
    if (!sync.live || sync.running) return;
    sync.running = true;
    try {
      do {
        const changes = sync.pending.slice(0, sync.importing ? 1 : 10);
        if (changes.length) mark("saving");
        const { data, error } = await client
          .rpc("chat_history", { car: vehicle, changes, since: sync.stamp })
          .abortSignal(AbortSignal.timeout(18000));
        if (error || !data?.stamp) throw Error();
        if (!sync.live) return;
        sync.pending.splice(0, changes.length);
        persist();
        if (sync.pending.length) continue;
        if (data.threads) {
          const remote: Thread[] = data.threads;
          const initial = !sync.ready;
          sync.stamp = data.stamp;
          sync.ready = true;
          set((prev) => {
            const id = initial && !opened.current ? sync.selected : prev[0].id;
            const chosen = remote.find((t) => t.id === id);
            if (chosen) return [chosen, ...remote.filter((t) => t !== chosen)];
            if (
              !remote.length ||
              (!prev[0].turns.length && (!initial || opened.current))
            )
              return [prev[0].turns.length ? blank() : prev[0], ...remote];
            return remote;
          });
        }
        if (sync.importing) {
          try {
            sessionStorage.removeItem(key);
            localStorage.removeItem(key);
          } catch {}
          sync.importing = false;
        }
        mark("ok");
      } while (sync.pending.length);
    } catch {
      if (sync.live) mark("error");
    } finally {
      sync.running = false;
    }
  }
  useEffect(() => {
    sync.live = true;
    return () => {
      sync.live = false;
    };
  }, [sync]);
  useEffect(() => {
    if (!active) return;
    const refresh = () => {
      if (!document.hidden) void flush();
    };
    refresh();
    window.addEventListener("online", refresh);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    const timer = setInterval(refresh, 12000);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", refresh);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [active]);
  useEffect(() => {
    if (sync.ready)
      try {
        sessionStorage.setItem(key + ".selected", current.id);
      } catch {}
  }, [current.id, status]);
  function send(op: Change) {
    sync.pending.push(op);
    persist();
    void flush();
  }
  const latest = useRef(new Map<string, Turn>());
  function put(turn: Turn) {
    latest.current.set(turn.id, turn);
    set((prev) =>
      prev.map((t) =>
        t.id === current.id
          ? {
              ...t,
              turns: [...t.turns.filter((x) => x.id !== turn.id), turn]
                .sort((a, b) => a.time - b.time)
                .slice(-60),
            }
          : t,
      ),
    );
    send({ id: current.id, turns: [turn] });
  }
  return {
    current,
    threads,
    status,
    ready: sync.ready,
    retry: flush,
    add: put,
    update: (id: string, patch: Partial<Turn>) => {
      const item =
        current.turns.find((t) => t.id === id) ?? latest.current.get(id);
      if (item)
        put({
          ...item,
          ...patch,
          updated: Math.max(
            Date.now(),
            (item.updated || 0) + 1,
            (latest.current.get(id)?.updated || 0) + 1,
          ),
        });
    },
    open: (thread: Thread = blank()) => {
      opened.current = true;
      set((prev) => [
        thread,
        ...prev.filter((t) => t.id !== thread.id && t.turns.length),
      ]);
      void flush();
    },
    remove: (id: string) => {
      set((prev) =>
        prev.length === 1 ? [blank()] : prev.filter((t) => t.id !== id),
      );
      send({ id, remove: true });
    },
  };
}
export type Chats = ReturnType<typeof useHistory>;
export function HistoryBar({
  chat,
  disabled,
}: {
  chat: Chats;
  disabled: boolean;
}) {
  const [open, show] = useState(false);
  return (
    <>
      <Stack direction="row" justifyContent="space-between">
        <Button
          size="small"
          disabled={disabled}
          startIcon={<History size={17} />}
          onClick={() => {
            show(true);
            void chat.retry();
          }}
        >
          Історія чатів
        </Button>
        <Button
          size="small"
          disabled={disabled}
          startIcon={<SquarePen size={17} />}
          onClick={() => chat.open()}
        >
          Новий чат
        </Button>
      </Stack>
      {chat.status === "saving" && (
        <LinearProgress aria-label="Синхронізація історії" />
      )}
      {chat.status === "error" && (
        <Alert
          severity="warning"
          action={<Button onClick={chat.retry}>Повторити</Button>}
        >
          Історія не синхронізована. Залиште вкладку відкритою до відновлення
          зв’язку.
        </Alert>
      )}
      <Dialog open={open} onClose={() => show(false)} fullWidth maxWidth="sm">
        <DialogTitle>Історія чатів</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary">
            Тексти й короткі підсумки доступні на всіх пристроях у вашому
            акаунті для цього авто. До 30 чатів по 60 запитів. Файли виписок
            залишаються на пристрої. Видалення чату не скасовує чернетки.
          </Typography>
          {!chat.threads.some((t) => t.turns.length) && (
            <Typography sx={{ mt: 2 }}>Поки немає розмов</Typography>
          )}
          {chat.threads.map((t) => {
            const first = t.turns[0],
              last = t.turns.at(-1);
            return first && last ? (
              <Stack key={t.id} direction="row" alignItems="center" mt={1}>
                <Button
                  sx={{
                    display: "block",
                    flex: 1,
                    minWidth: 0,
                    textAlign: "left",
                  }}
                  onClick={() => {
                    chat.open(t);
                    show(false);
                  }}
                >
                  <Typography noWrap>{first.text || "Документи"}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {new Date(last.time).toLocaleString("uk-UA")} · Запитів{" "}
                    {t.turns.length}
                    {t === chat.current ? " · Поточний" : ""}
                  </Typography>
                </Button>
                <IconButton
                  aria-label="Видалити чат"
                  onClick={() => {
                    if (
                      confirm("Видалити історію цього чату на всіх пристроях?")
                    )
                      chat.remove(t.id);
                  }}
                >
                  <Trash2 size={18} />
                </IconButton>
              </Stack>
            ) : null;
          })}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => show(false)}>Закрити</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
export function Transcript({
  turns,
  reopen,
  disabled,
}: {
  turns: Turn[];
  reopen: (turn: Turn) => void;
  disabled: boolean;
}) {
  const [expanded, expand] = useState(false);
  return (
    <>
      {turns.length > 3 && (
        <Button onClick={() => expand(!expanded)}>
          {expanded
            ? "Згорнути"
            : "Попередні повідомлення · " + (turns.length - 3)}
        </Button>
      )}
      {turns.slice(expanded ? 0 : -3).map((t) => (
        <Stack key={t.id} spacing={1}>
          <div className="sent">
            {!!t.files && (
              <Typography variant="caption" component="div">
                Файлів · {t.files}
              </Typography>
            )}
            {t.text}
          </div>
          {t.answer && (
            <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
              Відмітка · {t.answer}
            </Typography>
          )}
          {!!t.matches?.length && (
            <Button
              variant="outlined"
              size="small"
              disabled={disabled}
              sx={{ alignSelf: "flex-start" }}
              onClick={() => reopen(t)}
            >
              Відкрити збіги · {t.matches.length}
            </Button>
          )}
        </Stack>
      ))}
    </>
  );
}
