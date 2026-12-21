import { useState, useEffect, useRef } from "react";
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  IconButton,
  Stack,
  Tooltip,
  Typography,
  TextField,
  LinearProgress,
} from "@mui/material";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Expense, Vehicle } from "./types";
import type { Journal } from "./journal";
import { intent, money, rank, type Hint } from "./chatSearch";
import { startDraft } from "./eventDraft";
import EventEditor from "./EventEditor";

const price = (n: number | null) =>
  n == null ? "Без суми" : n.toLocaleString("uk-UA") + " ₴";
const date = (v: string) => v.split("-").reverse().join(".");
const example = "Купував фарби приблизно за 1 200 грн. Зміни суму на 1 475.";
type Props = {
  client: SupabaseClient;
  journal: Journal;
  car: Vehicle;
  save: (e: Expense) => Promise<void>;
};

async function understand(
  client: SupabaseClient,
  text: string,
  signal: AbortSignal,
): Promise<Hint | undefined> {
  const j = crypto.randomUUID();
  let read = false;
  try {
    for (let n = 0; n < 62 && !signal.aborted; n++) {
      const { data, error } = await client
        .rpc("assistant_request", n ? { j } : { j, message_text: text })
        .abortSignal(signal);
      if (error || !data) return;
      if (data.state !== "waiting") {
        read = true;
        if (data.state === "done" && data.result && !data.result.error)
          return data.result;
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  } catch {
    return;
  } finally {
    if (!read)
      void client.rpc("assistant_request", { j, discard: true }).then(() => {});
  }
}

export default function Assistant(props: Props) {
  const [open, show] = useState(false);
  return (
    <>
      <Tooltip title="Чат із журналом">
        <IconButton
          className="import-events"
          aria-label="Чат із журналом"
          onClick={() => show(true)}
        >
          <svg
            width="23"
            height="23"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M12 4H6a3 3 0 0 0-3 3v9a3 3 0 0 0 3 3h1v3l5-3h6a3 3 0 0 0 3-3v-4M7 10h4m-4 4h9M18 2l1.2 3.8L23 7l-3.8 1.2L18 12l-1.2-3.8L13 7l3.8-1.2Z" />
          </svg>
        </IconButton>
      </Tooltip>
      {open && <Chat {...props} close={() => show(false)} />}
    </>
  );
}

function Chat({
  client,
  journal,
  car,
  save,
  close,
}: Props & { close: () => void }) {
  const [text, type] = useState(""),
    [question, ask] = useState(""),
    [results, list] = useState<Expense[]>(),
    [item, pick] = useState<Expense>(),
    [amount, setAmount] = useState(""),
    [error, fail] = useState(""),
    [busy, lock] = useState(false),
    [waiting, wait] = useState(false),
    [local, fallback] = useState(false),
    [saving, writing] = useState(false),
    [editing, edit] = useState(false),
    [done, finish] = useState(""),
    [limit, more] = useState(4);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const vehicle = car.vehicle_id;
  const next = money(amount);
  const complicated =
    item &&
    (item.kind === "visit" ||
      item.kind === "parts" ||
      item.kind === "fuel" ||
      item.parts.length > 0);
  function reset() {
    controller.current?.abort();
    controller.current = null;
    wait(false);
    type("");
    ask("");
    list(undefined);
    pick(undefined);
    setAmount("");
    fail("");
    lock(false);
    fallback(false);
    finish("");
    more(4);
  }
  async function search() {
    if (!text.trim() || busy || saving) return;
    const reply = text.trim();
    const message = results ? (question + "\n" + reply).slice(-600) : reply;
    reset();
    ask(message);
    lock(true);
    const control = (controller.current = new AbortController());
    try {
      const rows = car.ledger.items;
      const names = await journal.titles(
        vehicle,
        rows.map((r) => r.id),
      );
      if (controller.current !== control) return;
      function suggest(hint?: Hint) {
        const request = intent(message, hint);
        if (results) {
          const follow = intent(reply, hint);
          request.next = follow.next ?? intent(question).next;
          request.old = follow.old ?? intent(question).old;
        }
        list(rank(rows, names, request));
        setAmount(request.next?.toString().replace(".", ",") ?? "");
      }
      suggest();
      lock(false);
      wait(true);
      const hint = await understand(client, message, control.signal);
      if (controller.current !== control || control.signal.aborted) return;
      fallback(!hint);
      if (hint) suggest(hint);
    } catch {
      if (controller.current === control)
        fail("Не вдалося завантажити журнал. Повторіть пошук.");
    } finally {
      if (controller.current === control) {
        lock(false);
        wait(false);
      }
    }
  }
  async function select(row: Expense) {
    if (waiting) {
      controller.current?.abort();
      controller.current = null;
      wait(false);
      fallback(true);
    }
    lock(true);
    fail("");
    try {
      const [record] = await journal.page(vehicle, [row]);
      if (!record || record.title !== row.title || record.version < 1)
        throw Error();
      pick(record);
    } catch {
      fail("Запис недоступний або змінився. Оновіть журнал і повторіть пошук.");
    } finally {
      lock(false);
    }
  }
  async function write(event: Expense) {
    if (
      !item ||
      saving ||
      event.id !== item.id ||
      event.version !== item.version ||
      !item.version
    )
      throw Error("Повторіть пошук.");
    writing(true);
    fail("");
    try {
      await save({ ...event, vehicleId: vehicle });
      finish("Збережено · " + event.title + " · " + price(event.paid));
      pick(undefined);
      list(undefined);
    } finally {
      writing(false);
    }
  }
  async function confirm() {
    if (!item || !next || next === item.paid || complicated || saving) return;
    const { photoCount, ...event } = item;
    try {
      await write({ ...event, paid: next });
    } catch (e) {
      fail(e instanceof Error ? e.message : "Не вдалося зберегти зміни.");
    }
  }
  if (editing && item)
    return (
      <EventEditor
        car={car}
        initial={item}
        draft={{ ...startDraft(item), ...(next ? { paid: amount } : {}) }}
        onSave={write}
        onClose={() => edit(false)}
      />
    );
  return (
    <Dialog
      fullWidth
      maxWidth="sm"
      open
      aria-label="Чат із журналом"
      onClose={(_, reason) => {
        if (!saving && reason !== "backdropClick") close();
      }}
    >
      <DialogTitle>
        Чат із журналом
        <Typography
          component="span"
          display="block"
          variant="body2"
          color="text.secondary"
        >
          {car.vehicle_name}
        </Typography>
      </DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2} aria-live="polite">
          {!question && (
            <>
              <Typography>
                Знайду витрату за назвою, тегами чи приблизною сумою. Можу
                підготувати зміну суми або відкрити запис для редагування.
              </Typography>
              <Box sx={{ p: 2, bgcolor: "var(--tint)", borderRadius: 2 }}>
                <Typography variant="caption" color="text.secondary">
                  Приклад запиту
                </Typography>
                <Typography>{example}</Typography>
                <Button onClick={() => type(example)}>
                  Використати приклад
                </Button>
              </Box>
              <Typography variant="body2" color="text.secondary">
                AI отримає лише ваш запит. Зміни зберігаються після
                підтвердження.
              </Typography>
            </>
          )}
          {question && (
            <Box
              sx={{
                alignSelf: "flex-end",
                whiteSpace: "pre-wrap",
                maxWidth: "94%",
                p: 1.5,
                bgcolor: "primary.main",
                color: "white",
                borderRadius: 2,
                overflowWrap: "anywhere",
              }}
            >
              {question}
            </Box>
          )}
          {busy && (
            <>
              <LinearProgress />
              <Typography>
                {results ? "Перевіряю запис…" : "Шукаю в журналі…"}
              </Typography>
            </>
          )}
          {error && <Alert severity="error">{error}</Alert>}
          {done && <Alert severity="success">{done}</Alert>}
          {results && !item && (
            <>
              <Typography variant="caption" color="text.secondary">
                {waiting
                  ? "AI уточнює збіги. Запис можна обрати вже зараз."
                  : local
                    ? "Пошук за словами й сумою"
                    : "AI уточнив результати пошуку"}
              </Typography>
              <Typography>
                {results.length
                  ? "Який запис ви мали на увазі?"
                  : waiting
                    ? "Перевіряю опис на Samsung…"
                    : "Збігів немає. Спробуйте вказати інше слово з назви або приблизну суму."}
              </Typography>
              {results.slice(0, limit).map((row) => (
                <Button
                  disabled={busy}
                  key={row.id}
                  variant="outlined"
                  onClick={() => select(row)}
                  sx={{
                    justifyContent: "space-between",
                    textAlign: "left",
                    textTransform: "none",
                    p: 1.5,
                    gap: 1,
                  }}
                >
                  <Box component="span" sx={{ overflowWrap: "anywhere" }}>
                    {row.title}
                    <Typography
                      component="span"
                      display="block"
                      variant="caption"
                      color="text.secondary"
                    >
                      {date(row.date)} · {row.category} · {row.source}
                    </Typography>
                  </Box>
                  <span style={{ whiteSpace: "nowrap" }}>
                    {price(row.paid)}
                  </span>
                </Button>
              ))}
              {results.length > limit && (
                <Button onClick={() => more(limit + 5)}>Ще збіги</Button>
              )}
            </>
          )}
          {item && (
            <>
              <Box>
                <Typography variant="h6" sx={{ overflowWrap: "anywhere" }}>
                  {item.title}
                </Typography>
                <Typography variant="body2">
                  {date(item.date)} · {item.category} · {item.source}
                </Typography>
              </Box>
              <Typography>
                Сума в журналі <strong>{price(item.paid)}</strong>
              </Typography>
              <TextField
                disabled={saving}
                label="Нова сума, ₴"
                value={amount}
                inputProps={{ inputMode: "decimal", maxLength: 18 }}
                onChange={(e) => setAmount(e.target.value)}
                error={!!amount && !next}
                helperText={
                  amount && !next
                    ? "Введіть додатну суму з точністю до копійок."
                    : undefined
                }
              />
              {next && (
                <Alert severity="info">
                  {next === item.paid
                    ? "Сума вже така сама."
                    : price(item.paid) + " → " + price(next)}
                </Alert>
              )}
              {complicated ? (
                <Typography variant="body2">
                  Перевірте пов’язані поля в редакторі перед збереженням.
                </Typography>
              ) : (
                <Button
                  variant="contained"
                  disabled={!next || next === item.paid || saving}
                  onClick={confirm}
                >
                  Підтвердити зміну суми
                </Button>
              )}
              <Button
                disabled={saving}
                variant={complicated ? "contained" : "outlined"}
                onClick={() => edit(true)}
              >
                Відкрити редактор
              </Button>
              <Button
                disabled={saving}
                onClick={() => {
                  pick(undefined);
                  fail("");
                }}
              >
                Обрати інший запис
              </Button>
            </>
          )}
          {!item && !done && !busy && (
            <Box
              component="form"
              onSubmit={(e) => {
                e.preventDefault();
                void search();
              }}
            >
              <TextField
                fullWidth
                autoFocus
                multiline
                minRows={2}
                maxRows={5}
                label={results ? "Уточніть пошук" : "Що потрібно змінити?"}
                inputProps={{ maxLength: 600 }}
                value={text}
                onChange={(e) => type(e.target.value)}
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    !e.shiftKey &&
                    !e.nativeEvent.isComposing
                  ) {
                    e.preventDefault();
                    void search();
                  }
                }}
              />
              <Button
                fullWidth
                sx={{ mt: 1.5 }}
                type="submit"
                variant="contained"
                disabled={!text.trim()}
              >
                Знайти запис
              </Button>
            </Box>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        {question && (
          <Button disabled={saving || busy} onClick={reset}>
            Новий запит
          </Button>
        )}
        <Button disabled={saving} onClick={close}>
          Закрити
        </Button>
      </DialogActions>
    </Dialog>
  );
}
