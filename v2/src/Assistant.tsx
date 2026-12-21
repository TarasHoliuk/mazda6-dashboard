import AIInbox from "./AIInbox";
import type { Debit } from "./bank";
import { wake } from "./wake";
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
import {
  intent,
  money,
  rank,
  plan,
  evaluate,
  type Plan,
  type Hint,
} from "./chatSearch";
import { startDraft } from "./eventDraft";
import EventEditor from "./EventEditor";

const price = (n: number | null) =>
  n == null ? "Без суми" : n.toLocaleString("uk-UA") + " ₴";
const date = (v: string) => v.split("-").reverse().join(".");
const example = "Купував фарби приблизно за 1 200 грн. Зміни суму на 1 475.";
type Props = {
  client: SupabaseClient;
  reload: () => Promise<unknown>;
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
  let read = false,
    submitted = false;
  try {
    for (let n = 0; n < 62 && !signal.aborted; n++) {
      const { data, error } = await client
        .rpc("assistant_request", submitted ? { j } : { j, message_text: text })
        .abortSignal(signal);
      if (error || !data) return;
      if (!submitted && data.state === "offline" && n < 3) {
        if (!n) void wake(client);
        await new Promise((resolve) => setTimeout(resolve, 1800));
        continue;
      }
      if (!submitted && data.state === "waiting") void wake(client);
      submitted = true;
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
  const bank = useState<Debit[]>([]);
  const payments = useState<Record<string, string>>({});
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
      {open && (
        <Chat
          payments={payments}
          bank={bank}
          {...props}
          close={() => show(false)}
        />
      )}
    </>
  );
}

function Chat({
  bank,
  payments,
  reload,
  client,
  journal,
  car,
  save,
  close,
}: Props & {
  payments: [
    Record<string, string>,
    React.Dispatch<React.SetStateAction<Record<string, string>>>,
  ];
  bank: [Debit[], React.Dispatch<React.SetStateAction<Debit[]>>];
  close: () => void;
}) {
  const [text, type] = useState(""),
    [question, ask] = useState(""),
    [filter, setFilter] = useState<Plan>(),
    [summary, summarize] = useState<ReturnType<typeof evaluate>>(),
    [comment, annotate] = useState(""),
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
    summarize(undefined);
    setFilter(undefined);
    annotate("");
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
      if (controller.current !== control || control.signal.aborted) return;
      let full: Expense[] | undefined;
      async function suggest(hint?: Hint) {
        const request = intent(message, hint);
        if (results) {
          const follow = intent(reply, hint);
          request.next = follow.next ?? intent(question).next;
          request.old = follow.old ?? intent(question).old;
        }
        const p = plan(message, hint);
        if (results && request.next && p.action === "find") p.action = "amount";
        const detailed =
          !!p.query ||
          !!p.start ||
          !!p.end ||
          p.category !== "all" ||
          p.action === "total" ||
          p.action === "comment";
        if (detailed && !full) {
          full = [];
          for (let i = 0; i < rows.length; i += 50) {
            const batch = rows.slice(i, i + 50);
            const page = await journal.page(vehicle, batch);
            if (control.signal.aborted) return;
            full.push(...page);
          }
        }
        if (controller.current !== control || control.signal.aborted) return;
        const report = detailed ? evaluate(full!, p) : undefined;
        const candidates = report?.rows ?? rows;
        const ranked = rank(candidates, names, request);
        const filtered = report && (p.action !== "amount" || !request.old);
        list(
          filtered
            ? candidates
            : ranked.length
              ? ranked
              : candidates === rows
                ? []
                : candidates,
        );
        setFilter(p);
        summarize(p.action === "total" ? report : undefined);
        annotate(p.comment);
        setAmount(
          p.action === "amount"
            ? (request.next?.toString().replace(".", ",") ?? "")
            : "",
        );
      }
      const response = understand(client, message, control.signal);
      await suggest();
      if (control.signal.aborted) return;
      lock(false);
      wait(true);
      const hint = await response;
      if (controller.current !== control || control.signal.aborted) return;
      fallback(!hint || hint.provider === "local");
      if (hint) await suggest(hint);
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
      finish(
        (filter?.action === "comment" ? "Коментар додано · " : "Збережено · ") +
          event.title +
          " · " +
          price(event.paid),
      );
      pick(undefined);
      list(undefined);
    } finally {
      writing(false);
    }
  }
  async function appendComment() {
    const value = comment.trim();
    if (!item || saving || !value || item.comments.includes(value)) return;
    const { photoCount, ...event } = item;
    const comments = [...event.comments, value];
    try {
      await write({
        ...event,
        comments,
        visit: event.visit ? { ...event.visit, comments } : null,
      });
    } catch (e) {
      fail(e instanceof Error ? e.message : "Не вдалося додати коментар.");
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
        draft={{
          ...startDraft(item),
          ...(next ? { paid: amount } : {}),
          ...(filter?.action === "comment" &&
          comment.trim() &&
          !item.comments.includes(comment.trim())
            ? { comment: [...item.comments, comment.trim()].join("\n") }
            : {}),
        }}
        onSave={write}
        onClose={() => edit(false)}
      />
    );
  return (
    <Dialog
      fullWidth
      maxWidth="md"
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
          {!question && !bank[0].length && (
            <>
              <Typography>
                Запитайте про витрати або додайте фото чеків, акт СТО та виписку
                разом. Перевірте кожну чернетку перед збереженням.
              </Typography>
              <Stack direction="row" flexWrap="wrap" gap={1}>
                {[
                  [example, "Змінити суму"],
                  [
                    "Скільки я витратив на обслуговування автомобіля за останні три місяці?",
                    "Витрати за 3 місяці",
                  ],
                  [
                    "Знайди останній візит на BRS і додай коментар про необхідність заміни амортизаторів.",
                    "Коментар до візиту",
                  ],
                ].map(([q, title]) => (
                  <Button
                    key={title}
                    size="small"
                    variant="outlined"
                    onClick={() => type(q)}
                  >
                    {title}
                  </Button>
                ))}
              </Stack>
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
                    ? "Локальний пошук"
                    : "AI уточнив результати пошуку · Codex"}
              </Typography>
              {summary && filter && (
                <Box sx={{ borderRadius: 2, p: 2, bgcolor: "var(--tint)" }}>
                  <Typography variant="body2">
                    {
                      {
                        maintenance: "СТО та запчастини",
                        fuel: "Пальне",
                        all: "Усі категорії",
                        visits: "Візити на СТО",
                      }[filter.category]
                    }
                    {filter.query && filter.query !== "__unknown__"
                      ? " · " + filter.query
                      : ""}
                  </Typography>
                  <Typography variant="body2">
                    {filter.start || filter.end
                      ? (filter.start
                          ? date(filter.start)
                          : "Початок журналу") +
                        " — " +
                        (filter.end ? date(filter.end) : "сьогодні")
                      : "Весь період"}
                  </Typography>
                  {filter.query === "__unknown__" ? (
                    <Typography>Уточніть категорію або період.</Typography>
                  ) : (
                    <>
                      <Typography variant="h5">
                        {price(summary.total)}
                      </Typography>
                      <Typography variant="body2">
                        Підтверджені записи · {summary.rows.length}
                      </Typography>
                      {!!(summary.omitted + summary.undated) && (
                        <Typography variant="caption">
                          Пропущено без точної дати · {summary.undated}. Без
                          підтвердження або суми · {summary.omitted}.
                        </Typography>
                      )}
                    </>
                  )}
                </Box>
              )}
              <Typography>
                {summary
                  ? "Записи в розрахунку"
                  : filter?.order === "latest" && results.length
                    ? "Найновіші збіги спочатку"
                    : results.length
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
              {filter?.action === "comment" ? (
                <>
                  <Typography variant="body2">
                    Наявні коментарі залишаться без змін.
                  </Typography>
                  {item.comments.map((c, i) => (
                    <Typography
                      key={i}
                      sx={{ overflowWrap: "anywhere" }}
                      variant="body2"
                    >
                      {c}
                    </Typography>
                  ))}
                  <TextField
                    label="Новий коментар"
                    multiline
                    minRows={2}
                    disabled={saving}
                    value={comment}
                    inputProps={{ maxLength: 1500 }}
                    onChange={(e) => annotate(e.target.value)}
                  />
                  {item.comments.includes(comment.trim()) && (
                    <Alert severity="warning">Такий коментар уже є.</Alert>
                  )}
                  <Button
                    variant="contained"
                    disabled={
                      saving ||
                      !comment.trim() ||
                      item.comments.includes(comment.trim())
                    }
                    onClick={appendComment}
                  >
                    Підтвердити додавання коментаря
                  </Button>
                </>
              ) : (
                <>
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
                </>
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
            <AIInbox
              bank={bank}
              payments={payments}
              reload={reload}
              car={car}
              client={client}
              save={save}
              search={search}
              bankPlan={async (msg) => {
                const control = new AbortController();
                const timer = setTimeout(() => control.abort(), 18000);
                try {
                  return plan(
                    msg,
                    await understand(client, msg, control.signal),
                  );
                } finally {
                  clearTimeout(timer);
                }
              }}
              text={text}
              type={type}
            />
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
