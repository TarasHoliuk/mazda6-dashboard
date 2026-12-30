import { useState, useEffect } from "react";
import {
  Button,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Stack,
  Typography,
  Switch,
  FormControlLabel,
  IconButton,
  Alert,
} from "@mui/material";
import { History, SquarePen, Trash2 } from "lucide-react";
import type { Turn, Thread } from "./conversation";
const blank = (): Thread => ({ id: crypto.randomUUID(), turns: [] });
type Archive = { threads: Thread[]; keep: boolean };
function read(key: string): Archive {
  try {
    const local = localStorage.getItem(key);
    const threads = JSON.parse(local || sessionStorage.getItem(key) || "[]");
    if (
      Array.isArray(threads) &&
      threads.length &&
      threads.every(
        (t) =>
          typeof t?.id === "string" &&
          Array.isArray(t.turns) &&
          t.turns.every(
            (x: Turn) =>
              typeof x?.text === "string" && typeof x.id === "string",
          ),
      )
    )
      return { threads, keep: !!local };
  } catch {}
  return { threads: [blank()], keep: false };
}
export function useHistory(owner: string, vehicle: string) {
  const key = "vm.chat.v1." + owner + "." + vehicle;
  const [{ threads, keep }, set] = useState(() => read(key));
  const [error, warn] = useState(false);
  const current = threads[0];
  useEffect(() => {
    try {
      if (keep) {
        localStorage.setItem(key, JSON.stringify(threads));
        sessionStorage.removeItem(key);
      } else {
        localStorage.removeItem(key);
        sessionStorage.setItem(key, JSON.stringify(threads));
      }
      warn(false);
    } catch {
      warn(true);
    }
  }, [threads, keep, key]);
  function change(fn: (ts: Turn[]) => Turn[]) {
    set((a) => ({
      ...a,
      threads: a.threads.map((t) =>
        t.id === current.id ? { ...t, turns: fn(t.turns).slice(-60) } : t,
      ),
    }));
  }
  return {
    current,
    threads,
    keep,
    error,
    add: (turn: Turn) =>
      change((ts) => [...ts.filter((t) => t.id !== turn.id), turn]),
    update: (id: string, patch: Partial<Turn>) =>
      change((ts) => ts.map((t) => (t.id === id ? { ...t, ...patch } : t))),
    toggle: () => set((a) => ({ ...a, keep: !a.keep })),
    open: (thread: Thread = blank()) =>
      set((a) => ({
        ...a,
        threads: [
          thread,
          ...a.threads.filter((t) => t.id !== thread.id && t.turns.length),
        ].slice(0, 30),
      })),
    remove: (id: string) =>
      set((a) => ({
        ...a,
        threads:
          a.threads.length === 1
            ? [blank()]
            : a.threads.filter((t) => t.id !== id),
      })),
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
          onClick={() => show(true)}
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
      {chat.error && (
        <Alert severity="warning">Не вдалося записати історію в браузер.</Alert>
      )}
      <Dialog open={open} onClose={() => show(false)} fullWidth maxWidth="sm">
        <DialogTitle>Історія чатів</DialogTitle>
        <DialogContent>
          <FormControlLabel
            control={<Switch checked={chat.keep} onChange={chat.toggle} />}
            label="Зберігати після закриття вкладки"
          />
          <Typography variant="body2" color="text.secondary">
            Для цього авто {chat.keep ? "у цьому браузері" : "у цій вкладці"}{" "}
            залишаються тексти й короткі підсумки без файлів. До 30 чатів по 60
            повідомлень. Видалення історії не скасовує чернетки.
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
                    if (confirm("Видалити історію цього чату?"))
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
export function Transcript({ turns }: { turns: Turn[] }) {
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
        </Stack>
      ))}
    </>
  );
}
