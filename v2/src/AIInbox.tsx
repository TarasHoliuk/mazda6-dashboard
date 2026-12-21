import { plan, type Plan } from "./chatSearch";
import { selectDebits } from "./bank";
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Chip,
} from "@mui/material";
import { wake } from "./wake";
import { readBank, statement } from "./statement";
import { reconcile, seedDebit, type Debit } from "./bank";
import { encode } from "./documentImage";
import Photos from "./Photos";
import { useState, useEffect, useRef } from "react";
import {
  Alert,
  Button,
  Dialog,
  DialogTitle,
  DialogContent,
  Stack,
  Tooltip,
  TextField,
  Typography,
} from "@mui/material";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Expense, Vehicle } from "./types";
import { rank, type Hint } from "./match";
import EventEditor from "./EventEditor";

const sources = {
  auto: "Документи",
  receipt: "Чек або скриншот",
  paper: "Паперовий чек",
  fishka: "Fishka",
  ukrnafta: "Укрнафта",
  visit: "Акт СТО",
};
type Mode = keyof typeof sources;
type Job = {
  id: string;
  mode: Mode;
  state: "queued" | "running" | "review" | "failed";
  draft?: import("./eventDraft").Draft;
  explanation?: string;
  attach?: boolean;
  result?: Expense & {
    provider?: "codex" | "local";
    hint?: Hint;
    action?: string;
    scope?: string;
    document?: string;
    pages?: number[];
  };
};
type Status = { paired: boolean; online: boolean; jobs?: Job[] };
const labels = {
  queued: "У черзі",
  running: "Обробка",
  review: "Не підтверджено",
  failed: "Не вдалося прочитати",
};
export default function AIInbox({
  client,
  car,
  reload,
  bank,
  payments: paymentState,
  save,
  search,
  bankPlan,
  text,
  type,
}: {
  client: SupabaseClient;
  car: Vehicle;
  reload: () => Promise<unknown>;
  payments: [
    Record<string, string>,
    React.Dispatch<React.SetStateAction<Record<string, string>>>,
  ];
  bank: [Debit[], React.Dispatch<React.SetStateAction<Debit[]>>];
  save: (entry: Expense) => Promise<void>;
  bankPlan: (text: string) => Promise<Plan>;
  search: () => Promise<void>;
  text: string;
  type: (v: string) => void;
}) {
  const [state, set] = useState<Status>(),
    [pair, code] = useState("");
  const [files, choose] = useState<File[]>([]);
  const [error, fail] = useState(""),
    [busy, lock] = useState(false),
    [seed, edit] = useState<Expense>();

  function candidates(job: Job) {
    return rank(
      job.mode === "receipt" || job.mode === "auto"
        ? car.ledger.items.map((x) => ({ ...x, title: x.title || x.category }))
        : car.ledger.items,
      job.result ?? ({} as Expense),
      job.result?.scope ?? job.explanation ?? "",
      job.mode === "receipt" || job.mode === "auto"
        ? null
        : job.mode === "visit",
    );
  }
  function suggestAttach(job: Job) {
    if (job.attach || job.state === "failed") return true;
    if (job.draft || job.result?.action === "new") return false;
    const rows = candidates(job);
    return (
      rows.length > 0 &&
      (job.result?.action === "attach" ||
        (rows[0].reasons.includes("назва") &&
          /наявн|існуюч|прикріп/i.test(
            job.result?.scope ?? job.explanation ?? "",
          )) ||
        (rows[0].score >= 7 && rows[0].reasons.length >= 2))
    );
  }
  function review(job: Job) {
    if (suggestAttach(job)) pick(job);
    else if (job.result) edit(merged(job));
  }
  const [matching, pick] = useState<Job>();
  const waiting = !!state?.jobs?.some(
    (j) => j.state === "queued" || j.state === "running",
  );
  const seq = useRef(0);
  async function rpc(op: string, args: Record<string, unknown> = {}) {
    const n = ++seq.current;
    const { data, error } = await client.rpc("ai_tasks", {
      op,
      car: car.vehicle_id,
      ...args,
    });
    if (error || !data)
      throw Error(
        "Не вдалося виконати дію. Оновіть чергу й перевірте підключення.",
      );
    if (n === seq.current) {
      set(data);
      fail((old) => (old.startsWith("Черга недоступна") ? "" : old));
    }
    return data as Status;
  }
  async function act(f: () => Promise<void>) {
    lock(true);
    fail("");
    try {
      await f();
    } catch (e) {
      fail(
        e instanceof Error && /[а-яії]/i.test(e.message)
          ? e.message
          : "Перевірте формат і розмір зображень.",
      );
    } finally {
      lock(false);
    }
  }
  useEffect(() => {
    if (busy || seed) return;
    let reading = false;
    const refresh = () => {
      if (!document.hidden && !matching && !reading) {
        reading = true;
        rpc("list")
          .catch(() => fail("Черга недоступна. Повторюємо запит…"))
          .finally(() => {
            reading = false;
          });
      }
    };
    refresh();
    const timer = setInterval(refresh, waiting ? 2500 : 25000);
    return () => {
      clearInterval(timer);
      seq.current++;
    };
  }, [busy, seed, matching, waiting]);
  // Reuse the job id when delivery succeeded but the network dropped the response.
  const submission = useRef<string | null>(null);
  const [expanded, expand] = useState(false);
  const [limit, more] = useState(15);
  const [bankRows, setBank] = bank;
  const jobs = state?.jobs ?? [];

  const [links, link] = paymentState;
  const autoMatches = reconcile(
    bankRows,
    jobs.flatMap((j) => (j.result ? [{ ...j.result, id: j.id }] : [])),
  );
  const matches = new Map<string, Debit>();
  for (const { id } of jobs) {
    const row = bankRows.find((r) => r.id === links[id]);
    if (row) matches.set(id, row);
  }
  for (const [id, row] of autoMatches)
    if (!(id in links) && ![...matches.values()].includes(row))
      matches.set(id, row);
  const used = new Set(matches.values());
  const candidatesBank = bankRows.filter(
    (r) => !used.has(r) && (expanded || (r.category && !r.hidden)),
  );
  const bankSeed = bankRows.find((r) => r.id === seed?.id);
  const removeRow = (id: string) =>
    setBank((prev) => prev.filter((r) => r.id !== id));
  function merged(job: Job) {
    const r = matches.get(job.id);
    return {
      ...job.result!,
      id: job.id,
      ...(r ? { source: "Картка", date: r.date, paid: r.paid } : {}),
    };
  }
  function consume(jobId: string) {
    const r = matches.get(jobId);
    if (r) removeRow(r.id);
  }
  const change = (next: File[]) => {
    submission.current = null;
    choose(next);
    fail("");
  };
  async function send() {
    if (!files.length) {
      await search();
      return;
    }
    const images = files.filter((f) => !statement(f));
    if (images.length > 8) throw Error("Додайте до восьми фото за раз.");
    if (images.length && !state?.paired)
      throw Error("Для фото прив’яжіть сервер.");
    if (files.filter(statement).length > 4)
      throw Error("Додайте до чотирьох виписок за раз.");
    const rows: Debit[] = [];
    for (const f of files.filter(statement)) {
      try {
        rows.push(...(await readBank(f)));
      } catch (e) {
        throw Error(
          f.name +
            " — " +
            (e instanceof Error && /[а-яії]/i.test(e.message)
              ? e.message
              : "Перевірте формат виписки або експортуйте CSV."),
        );
      }
    }
    if (rows.length + bankRows.length > 5000)
      throw Error("У чаті може бути до 5 000 списань. Зменште період виписки.");
    if (images.length) {
      const photos = [];
      for (const f of images) photos.push(await encode(f));
      const j = (submission.current ??= crypto.randomUUID());
      const data = await rpc("submit", {
        j,
        mode: "auto",
        photos,
        entry: { explanation: text },
      });
      if (!data.jobs?.some((job) => job.id === j))
        throw Error("Перевірте чергу.");
      void wake(client);
    }
    const period =
      rows.length && !images.length && text.trim() && state?.paired
        ? await bankPlan(text)
        : plan(text);
    const picked = selectDebits(rows, text, period);
    setBank((prev) => [
      ...prev,
      ...picked.filter(
        (r) =>
          !prev.some(
            (x) => x.date === r.date && x.paid === r.paid && x.name === r.name,
          ),
      ),
    ]);
    expand(false);
    change([]);
    type("");
    more(15);
  }
  const status = state?.online
    ? "AI-сервер на зв’язку"
    : "AI-сервер тимчасово недоступний. Фото залишаться в черзі.";
  const hasRows = jobs.length + bankRows.length > 0;
  const money = (v?: number | null) =>
    v == null
      ? "—"
      : v.toLocaleString("uk-UA", { minimumFractionDigits: 2 }) + " ₴";
  const duplicate = (r: Debit) =>
    car.ledger.items.some((x) => x.date === r.date && x.paid === r.paid) ||
    bankRows.some(
      (x) => x.id !== r.id && x.date === r.date && x.paid === r.paid,
    );
  return (
    <>
      <Stack spacing={1.5}>
        {error && <Alert severity="warning">{error}</Alert>}
        {state && !state.paired && (
          <Stack direction="row">
            <TextField
              size="small"
              label="Одноразовий код сервера"
              type="password"
              autoComplete="off"
              value={pair}
              onChange={(e) => code(e.target.value)}
            />
            <Button
              disabled={busy || !pair.trim()}
              onClick={() =>
                act(async () => {
                  await rpc("pair", { pair: pair.trim() });
                  code("");
                })
              }
            >
              Прив’язати Samsung
            </Button>
          </Stack>
        )}
        {hasRows && (
          <>
            <Stack
              direction="row"
              alignItems="center"
              justifyContent="space-between"
              flexWrap="wrap"
            >
              <Typography variant="subtitle1" fontWeight={700}>
                На перевірку · {jobs.length + candidatesBank.length}
              </Typography>
              {!!bankRows.length && (
                <Button
                  size="small"
                  onClick={() => {
                    expand(!expanded);
                    more(15);
                  }}
                >
                  {expanded
                    ? "Лише авто"
                    : "Усі списання (" + bankRows.length + ")"}
                </Button>
              )}
            </Stack>
            {!!bankRows.length && (
              <Typography variant="caption">
                Виписка зберігається до оновлення сторінки. Автовитрати
                позначено за описом і MCC. Збіги за датою та сумою об’єднано для
                перевірки.
              </Typography>
            )}
            {waiting && (
              <Alert severity="info">
                Обробляю фото. Дочекайтеся звірки з випискою.
              </Alert>
            )}
            <TableContainer
              sx={{
                border: "1px solid",
                borderColor: "divider",
                borderRadius: 2,
                maxHeight: 370,
                "& td, & th": {
                  px: { xs: 0.75, sm: 1.5 },
                  overflowWrap: "anywhere",
                },
                "& td:nth-of-type(2)": { whiteSpace: "nowrap" },
                "& td:last-child": { width: { xs: 95, sm: 160 } },
                "& td button": {
                  fontSize: { xs: 11, sm: 13 },
                  textTransform: "none",
                  minWidth: 0,
                },
              }}
            >
              <Table stickyHeader size="small" aria-label="Чернетки витрат">
                <TableHead>
                  <TableRow>
                    <TableCell>Дата й операція</TableCell>
                    <TableCell align="right">Сума</TableCell>
                    <TableCell align="right">Дії</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {jobs.map((job) => {
                    const r = matches.get(job.id),
                      d = job.draft,
                      v = job.result;
                    const title =
                      d?.service ||
                      d?.station ||
                      d?.title ||
                      v?.visit?.service ||
                      v?.station ||
                      v?.title ||
                      sources[job.mode];
                    const payments = bankRows.filter(
                      (x) =>
                        x === r ||
                        (!used.has(x) &&
                          (x.date === v?.date ||
                            x.paid === v?.paid ||
                            x.category)),
                    );
                    return (
                      <TableRow key={job.id} hover>
                        <TableCell>
                          <strong>{title}</strong>
                          <Typography display="block" variant="caption">
                            {d?.date || v?.date || r?.date} ·{" "}
                            {labels[job.state]}{" "}
                            {v?.pages?.length
                              ? " · Фото " + v.pages.join(", ")
                              : ""}
                          </Typography>
                          {r && (
                            <Typography
                              display="block"
                              variant="caption"
                              color="success.main"
                            >
                              Виписка · {r.name} · {money(r.paid)}
                            </Typography>
                          )}
                          {v && payments.length > 0 && !d && (
                            <TextField
                              size="small"
                              select
                              fullWidth
                              label="Платіж"
                              sx={{ mt: 1, minWidth: 135, maxWidth: 265 }}
                              slotProps={{
                                select: { native: true },
                                inputLabel: { shrink: true },
                              }}
                              value={r?.id ?? ""}
                              onChange={(e) =>
                                link({ ...links, [job.id]: e.target.value })
                              }
                            >
                              <option value="">Без виписки</option>
                              {payments.map((x) => (
                                <option key={x.id} value={x.id}>
                                  {x.date} · {money(x.paid)} · {x.name}
                                </option>
                              ))}
                            </TextField>
                          )}
                          {r &&
                            v &&
                            ((v.paid != null && v.paid !== r.paid) ||
                              (v.date && v.date !== r.date)) && (
                              <Typography
                                color="warning.main"
                                variant="caption"
                                display="block"
                              >
                                Є розбіжність. Для нового запису візьмемо дату й
                                суму з виписки.
                              </Typography>
                            )}
                        </TableCell>
                        <TableCell align="right">
                          {d ? d.paid + " ₴" : money(v?.paid ?? r?.paid)}
                        </TableCell>
                        <TableCell align="right">
                          {(job.state === "review" ||
                            job.state === "failed") && (
                            <>
                              <Button
                                size="small"
                                disabled={busy}
                                onClick={() => review(job)}
                              >
                                {suggestAttach(job)
                                  ? "Звірити наявний запис"
                                  : "Редагувати"}
                              </Button>
                              {!job.attach && v && job.state === "review" && (
                                <Button
                                  size="small"
                                  disabled={busy}
                                  onClick={() =>
                                    suggestAttach(job)
                                      ? edit(merged(job))
                                      : pick(job)
                                  }
                                >
                                  {suggestAttach(job)
                                    ? "Створити окремий запис"
                                    : "Прикріпити"}
                                </Button>
                              )}
                            </>
                          )}
                          <Button
                            color="inherit"
                            size="small"
                            disabled={busy}
                            onClick={() =>
                              act(async () => {
                                if (
                                  confirm(
                                    "Відхилити чернетку й видалити її фото?",
                                  )
                                )
                                  await rpc("cancel", { j: job.id });
                              })
                            }
                          >
                            Відхилити
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                  {candidatesBank.slice(0, limit).map((r) => (
                    <TableRow hover key={r.id}>
                      <TableCell>
                        <strong>{r.name}</strong>
                        <Typography display="block" variant="caption">
                          {r.date} · {r.category || "Інше"} · Виписка
                        </Typography>
                        {duplicate(r) && (
                          <Typography color="warning.main" variant="caption">
                            Можливий повтор
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell align="right">{money(r.paid)}</TableCell>
                      <TableCell align="right">
                        <Button
                          size="small"
                          disabled={busy || waiting || !state}
                          onClick={() => edit(seedDebit(r))}
                        >
                          Редагувати
                        </Button>
                        <Button
                          size="small"
                          disabled={busy || waiting}
                          color="inherit"
                          onClick={() => removeRow(r.id)}
                        >
                          Пропустити
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
            {!candidatesBank.length && !jobs.length && (
              <Typography>
                Явних автовитрат немає. Відкрийте всі списання для ручного
                вибору.
              </Typography>
            )}
            {candidatesBank.length > limit && (
              <Button onClick={() => more(limit + 25)}>Показати ще</Button>
            )}
            {!!bankRows.length && (
              <Button
                color="inherit"
                size="small"
                disabled={busy || waiting}
                onClick={() => {
                  if (confirm("Прибрати незбережені списання з чату?")) {
                    setBank([]);
                    link({});
                  }
                }}
              >
                Прибрати виписку
              </Button>
            )}
          </>
        )}
        <Stack
          spacing={1}
          sx={{
            p: 1.5,
            border: "1px solid",
            borderColor: "divider",
            borderRadius: 2,
          }}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            if (!busy) change([...files, ...Array.from(e.dataTransfer.files)]);
          }}
        >
          <TextField
            fullWidth
            multiline
            autoFocus
            minRows={2}
            maxRows={5}
            label="Повідомлення"
            placeholder="Звір акт СТО з випискою та знайди інші витрати на авто"
            inputProps={{ maxLength: 600 }}
            value={text}
            disabled={busy}
            onChange={(e) => {
              submission.current = null;
              type(e.target.value);
            }}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                if (!busy && (files.length || text.trim())) void act(send);
              }
            }}
          />
          <Stack direction="row" gap={1} flexWrap="wrap">
            {files.map((f, i) => (
              <Chip
                key={i}
                disabled={busy}
                label={f.name}
                onDelete={() => change(files.filter((_, n) => n !== i))}
                sx={{ maxWidth: "100%" }}
              />
            ))}
          </Stack>
          <Stack direction="row" alignItems="center" flexWrap="wrap" gap={1}>
            {state?.paired && (
              <Tooltip title={status}>
                <span
                  tabIndex={0}
                  aria-label={status}
                  style={{
                    width: 10,
                    height: 10,
                    borderRadius: "50%",
                    background: state.online ? "#169749" : "#d23939",
                  }}
                />
              </Tooltip>
            )}
            <Button
              component="label"
              disabled={busy}
              startIcon={
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                >
                  <path d="m20 12-8.5 8.5a6 6 0 0 1-8.5-8.5l10-10a4 4 0 0 1 5.7 5.7l-9.8 9.8a2 2 0 0 1-2.8-2.8L15 6" />
                </svg>
              }
            >
              Додати файли
              <input
                hidden
                multiple
                type="file"
                accept="image/*,.csv,.xlsx,.pdf"
                onChange={(e) => {
                  change([...files, ...Array.from(e.target.files ?? [])]);
                  e.target.value = "";
                }}
              />
            </Button>
            <Button
              sx={{ ml: "auto" }}
              variant="contained"
              disabled={busy || (!files.length && !text.trim())}
              onClick={() => act(send)}
            >
              {busy ? "Обробка…" : "Надіслати"}
            </Button>
          </Stack>
          <Typography variant="caption" color="text.secondary">
            До 8 фото · Виписка CSV, XLSX або текстовий PDF. Фото й текст запиту
            отримує OpenAI. Файли виписок обробляються у браузері.
          </Typography>
        </Stack>
      </Stack>
      {matching && (
        <Dialog open fullWidth onClose={() => !busy && pick(undefined)}>
          <DialogTitle>Прикріпити фото · {car.vehicle_name}</DialogTitle>
          <DialogContent>
            <Stack spacing={2}>
              <Alert severity="info">
                Зміняться лише вкладення. Виберіть запис і перевірте його перед
                підтвердженням.
              </Alert>
              {error && <Alert severity="warning">{error}</Alert>}
              <Typography>{matching.explanation}</Typography>
              <Typography>
                На документі · {matching.result?.date || "Дата невідома"} ·{" "}
                {matching.result?.paid ?? "?"} ₴
              </Typography>
              <Photos
                auto
                load={async () => {
                  const { data, error } = await client.rpc("event_photos", {
                    car: car.vehicle_id,
                    item: matching.id,
                  });
                  if (error) throw error;
                  return data;
                }}
              />
              {(() => {
                const rows = candidates(matching);
                return (
                  <>
                    {!rows.length ? (
                      <Alert severity="warning">
                        Немає записів відповідного типу.
                      </Alert>
                    ) : (
                      (!rows[0].score || rows[0].score === rows[1]?.score) && (
                        <Alert severity="warning">
                          Однозначного збігу немає. Звірте вручну.
                        </Alert>
                      )
                    )}
                    {rows.map(({ row, reasons }) => {
                      const title = [
                        row.visit?.service ||
                          row.station ||
                          row.title ||
                          row.category,
                        row.date,
                        (row.paid ?? "?") + " ₴",
                        row.odometer_km != null ? row.odometer_km + " км" : "",
                      ]
                        .filter(Boolean)
                        .join(" · ");
                      return (
                        <Button
                          variant="outlined"
                          disabled={busy}
                          key={row.id}
                          onClick={() =>
                            act(async () => {
                              if (
                                !window.confirm(
                                  "Прикріпити фото до запису " + title + "?",
                                )
                              )
                                return;
                              await rpc("attach", {
                                j: matching.id,
                                entry: { id: row.id, version: row.version },
                              });
                              consume(matching.id);
                              pick(undefined);
                              await reload();
                            })
                          }
                        >
                          {title}{" "}
                          {reasons.length
                            ? " · Збіг — " + reasons.join(", ")
                            : ""}
                        </Button>
                      );
                    })}
                  </>
                );
              })()}
              <Button disabled={busy} onClick={() => pick(undefined)}>
                Назад
              </Button>
            </Stack>
          </DialogContent>
        </Dialog>
      )}
      {seed && (
        <EventEditor
          car={car}
          seed={seed}
          draft={state?.jobs?.find((x) => x.id === seed.id)?.draft}
          flexible={!!bankSeed}
          keep={
            bankSeed
              ? undefined
              : async (entry) => {
                  await rpc("draft", { entry, j: seed.id });
                }
          }
          attachments={
            bankSeed ? (
              <Alert severity="info">
                Виписка · {bankSeed.date} · {bankSeed.name} ·{" "}
                {money(bankSeed.paid)}
              </Alert>
            ) : (
              <Stack spacing={1} sx={{ mb: 2 }}>
                <Alert severity="info">
                  {matches.has(seed.id) && (
                    <Typography>
                      За випискою · {matches.get(seed.id)?.date} ·{" "}
                      {money(matches.get(seed.id)?.paid)}. На фото ·{" "}
                      {jobs.find((j) => j.id === seed.id)?.result?.date} ·{" "}
                      {money(jobs.find((j) => j.id === seed.id)?.result?.paid)}
                    </Typography>
                  )}
                  {seed.note}{" "}
                  {state?.jobs?.find((x) => x.id === seed.id)?.explanation}
                </Alert>
                <Photos
                  auto
                  load={async () => {
                    const { data, error } = await client.rpc("event_photos", {
                      car: car.vehicle_id,
                      item: seed.id,
                    });
                    if (error) throw error;
                    return data;
                  }}
                />
              </Stack>
            )
          }
          onClose={() => edit(undefined)}
          onSave={async (entry) => {
            if (bankSeed) {
              await save({ ...entry, vehicleId: car.vehicle_id });
              removeRow(seed.id);
              return;
            }
            await rpc("apply", { entry, j: seed.id });
            consume(seed.id);
            await reload();
          }}
        />
      )}
    </>
  );
}
