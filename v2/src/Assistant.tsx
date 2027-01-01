import { useHistory, HistoryBar, Transcript, type Chats } from "./History";
import { pack, type Turn, searchLinks, resolveLinks } from "./conversation";
import Photos from "./Photos";
import DocRevision from "./DocRevision";
import { Car } from "lucide-react";
import AIInbox from "./AIInbox";
import type { Debit } from "./bank";
import { wake } from "./wake";
import { useState, useEffect, useRef } from "react";
import {
  Alert,
  Box,
  Button,
  Stack,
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
  owner: string;
  active: boolean;
  client: SupabaseClient;
  reload: () => Promise<unknown>;
  journal: Journal;
  car: Vehicle;
  saveBatch: (rows: Expense[]) => Promise<void>;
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
  const chat = useHistory(
    props.owner,
    props.car.vehicle_id,
    props.client,
    props.active,
  );
  if (props.active && !chat.ready && chat.status !== "error")
    return <LinearProgress aria-label="Завантаження історії" />;
  // Keep statement candidates in memory only, isolated by conversation.
  return (
    <>
      {chat.threads.map((t) => (
        <Session
          key={t.id}
          chat={chat}
          {...props}
          active={props.active && chat.current.id === t.id}
        />
      ))}
    </>
  );
}
function Session(props: Props & { chat: Chats }) {
  const bank = useState<Debit[]>([]);
  const payments = useState<Record<string, string>>({});
  return props.active ? (
    <Chat payments={payments} bank={bank} {...props} />
  ) : null;
}

function Chat({
  chat,
  bank,
  payments,
  reload,
  client,
  journal,
  car,
  save,
  saveBatch,
}: Props & {
  chat: Chats;
  payments: [
    Record<string, string>,
    React.Dispatch<React.SetStateAction<Record<string, string>>>,
  ];
  bank: [Debit[], React.Dispatch<React.SetStateAction<Debit[]>>];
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
    [revising, revise] = useState(false),
    [editing, edit] = useState(false),
    [done, finish] = useState(""),
    [limit, more] = useState(4);
  const [sending, setSending] = useState(false);
  const [restored, restore] = useState<{
    changed: Set<string>;
    missing: number;
  }>();
  const turn = useRef("");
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
    restore(undefined);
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
    const message = reply;
    const id = (turn.current = crypto.randomUUID());
    chat.add({ id, text: message, time: Date.now() });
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
        const p = plan(message, hint);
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
        const found = filtered
          ? candidates
          : ranked.length
            ? ranked
            : candidates === rows
              ? []
              : candidates;
        list(found);
        const matches = searchLinks(found, message);
        chat.update(id, {
          matches,
          answer:
            (p.action === "total" && report
              ? price(report.total) + " · Записів " + found.length
              : "Знайдено записів · " + found.length) +
            (matches.length < found.length
              ? ". Збережено посилання на перші " + matches.length
              : ""),
        });
        setFilter(p);
        summarize(p.action === "total" ? report : undefined);
        annotate(p.comment);
        setAmount(
          p.action === "amount"
            ? (request.next?.toString().replace(".", ",") ?? "")
            : "",
        );
      }
      const response = understand(
        client,
        pack(chat.current.turns, message),
        control.signal,
      );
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
  async function reopen(t: Turn) {
    if (!t.matches?.length || busy || saving || item) return;
    reset();
    const control = (controller.current = new AbortController());
    turn.current = t.id;
    lock(true);
    try {
      const rows = await journal.linkedRows(
        vehicle,
        t.matches.map(([id]) => id),
      );
      if (control.signal.aborted) return;
      const { current, changed, missing } = resolveLinks(t.matches, rows);
      restore({ changed, missing });
      ask(t.text);
      setFilter(plan(t.text));
      list(current);
    } catch {
      if (!control.signal.aborted)
        fail("Не вдалося оновити збіги. Перевірте зв’язок і спробуйте ще раз.");
    } finally {
      if (!control.signal.aborted) lock(false);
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
      await journal.assertVersion(vehicle, event);
      await save({ ...event, vehicleId: vehicle });
      chat.update(turn.current, { answer: "Зміни збережено" });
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
  if (revising && item)
    return (
      <DocRevision
        request={{ target: item, text: question }}
        journal={journal}
        car={car}
        client={client}
        save={save}
        close={(saved) => {
          revise(false);
          if (saved) {
            reset();
            finish("Зміни збережено");
          }
        }}
      />
    );
  if (editing && item)
    return (
      <EventEditor
        car={car}
        initial={item}
        attachments={
          item.photoCount !== 0 ? (
            <Photos auto load={() => journal.photos(vehicle, item.id)} />
          ) : undefined
        }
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
    <section className="conversation" aria-label="Чат із журналом">
      <div className="between chat-caption">
        <span className="inline">
          <Car size={17} />
          {car.vehicle_name} {car.plate}
        </span>
      </div>
      <HistoryBar chat={chat} disabled={saving || busy || sending || !!item} />
      <Stack spacing={2} aria-live="polite">
        <Transcript
          key={chat.current.id}
          turns={chat.current.turns}
          reopen={reopen}
          disabled={saving || busy || sending || !!item}
        />
        {!chat.current.turns.length && !question && !bank[0].length && (
          <>
            <div className="chat-intro">
              <div className="ai-name">
                <img src="./brand/mark.svg" alt="" />
                Відмітка <small>· AI</small>
              </div>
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
            </div>
          </>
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
              {restored
                ? "Актуальні дані журналу · змінено " +
                  restored.changed.size +
                  " · недоступно " +
                  restored.missing
                : waiting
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
                    ? (filter.start ? date(filter.start) : "Початок журналу") +
                      " — " +
                      (filter.end ? date(filter.end) : "сьогодні")
                    : "Весь період"}
                </Typography>
                {filter.query === "__unknown__" ? (
                  <Typography>Уточніть категорію або період.</Typography>
                ) : (
                  <>
                    <Typography variant="h5">{price(summary.total)}</Typography>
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
                    : restored
                      ? "Ці записи більше недоступні."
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
                  {restored?.changed.has(row.id) && (
                    <Typography
                      component="span"
                      color="warning.main"
                      variant="caption"
                    >
                      {" "}
                      · Змінено після пошуку
                    </Typography>
                  )}
                  <Typography
                    component="span"
                    display="block"
                    variant="caption"
                    color="text.secondary"
                  >
                    {date(row.date)} · {row.category} · {row.source}
                  </Typography>
                </Box>
                <span style={{ whiteSpace: "nowrap" }}>{price(row.paid)}</span>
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
            {item.photoCount !== 0 && (
              <Button onClick={() => revise(true)}>
                Звірити за прикріпленим фото
              </Button>
            )}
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
        {!item && !busy && (
          <AIInbox
            chat={chat}
            setSending={setSending}
            clearSearch={() => {
              if (question || done) reset();
            }}
            journal={journal}
            bank={bank}
            payments={payments}
            reload={reload}
            car={car}
            client={client}
            save={save}
            saveBatch={saveBatch}
            search={search}
            bankSemantic={async (msg) => {
              const control = new AbortController();
              const timer = setTimeout(() => control.abort(), 118000);
              try {
                return await understand(client, msg, control.signal);
              } finally {
                clearTimeout(timer);
              }
            }}
            bankPlan={async (msg) => {
              const control = new AbortController();
              const timer = setTimeout(() => control.abort(), 18000);
              try {
                return plan(
                  msg,
                  await understand(
                    client,
                    pack(chat.current.turns, msg),
                    control.signal,
                  ),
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
    </section>
  );
}
