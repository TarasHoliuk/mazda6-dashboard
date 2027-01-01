import { classify, reviewGroups } from "./statementAI";
import {
  paymentSearch,
  charge,
  expenseAmount,
  documentWarning,
  visitReview,
} from "./bank";
import type { Chats } from "./History";
import { attachmentStatus, pack, unpack } from "./conversation";
import { Check } from "lucide-react";
import { startDraft, parseDraft } from "./eventDraft";
import { odometerWarning } from "./odometer";
import {
  photoMatches,
  suggested as suggestedEntry,
  type PhotoPlan,
} from "./match";
import DocRevision, { type Revision } from "./DocRevision";
import { editingDocument } from "./documentEdit";
import type { Journal } from "./journal";
import { FilePenLine } from "lucide-react";
import { SymbolTile } from "./Visuals";
import { Pencil, X, Paperclip as Attach, FilePlus } from "lucide-react";
import { ArrowUp, Paperclip } from "lucide-react";
import { plan, type Plan } from "./chatSearch";
import { selectDebits, mergeDebits, duplicateCheck } from "./bank";
import {
  Table,
  Checkbox,
  DialogActions,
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
  generation?: number;
  pages?: number[];
  id: string;
  mode: Mode;
  state: "queued" | "running" | "review" | "failed";
  draft?: import("./eventDraft").Draft;
  explanation?: string;
  attach?: boolean;
  result?: PhotoPlan & {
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
  chat,
  setSending,
  clearSearch,
  client,
  journal,
  car,
  reload,
  bank,
  payments: paymentState,
  save,
  saveBatch,
  search,
  bankSemantic,
  bankPlan,
  text,
  type,
}: {
  chat: Chats;
  setSending: (v: boolean) => void;
  clearSearch: () => void;
  client: SupabaseClient;
  journal: Journal;
  car: Vehicle;
  reload: () => Promise<unknown>;
  payments: [
    Record<string, string>,
    React.Dispatch<React.SetStateAction<Record<string, string>>>,
  ];
  bank: [Debit[], React.Dispatch<React.SetStateAction<Debit[]>>];
  saveBatch: (rows: Expense[]) => Promise<void>;
  save: (entry: Expense) => Promise<void>;
  bankSemantic: (text: string) => Promise<unknown>;
  bankPlan: (text: string) => Promise<Plan>;
  search: () => Promise<void>;
  text: string;
  type: (v: string) => void;
}) {
  const [analysis, describe] = useState("");
  const [revision, revise] = useState<Revision>();
  const [state, set] = useState<Status>(),
    [pair, code] = useState("");
  const [others, showOthers] = useState(false);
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
  function isUpdate(job: Job) {
    return (
      job.state === "review" &&
      (job.result?.action === "edit" || job.result?.action === "edit_attach")
    );
  }
  function proposal(job: Job) {
    if (!isUpdate(job) || !job.result || job.result.target) return;
    const best = suggestedEntry(photoMatches(car.ledger.items, job.result));
    if (
      !best ||
      all.some(
        (other) =>
          other.id !== job.id &&
          isUpdate(other) &&
          other.result &&
          suggestedEntry(photoMatches(car.ledger.items, other.result))?.id ===
            best.id,
      )
    )
      return;
    return best;
  }
  function suggestAttach(job: Job) {
    if (job.attach || job.state === "failed") return true;
    if (job.draft || job.result?.action === "new") return false;
    if (job.result?.action === "attach") return true;
    const rows = candidates(job);
    return (
      rows.length > 0 &&
      ((job.result?.provider !== "codex" &&
        rows[0].reasons.includes("назва") &&
        /наявн|існуюч|прикріп/i.test(
          job.result?.scope ?? job.explanation ?? "",
        )) ||
        (rows[0].score >= 7 && rows[0].reasons.length >= 2))
    );
  }
  const [savedCount, saved] = useState(0);
  const draftList = useRef<HTMLDivElement>(null);
  function completed(id: string) {
    consume(id);
    set((old) => old && { ...old, jobs: old.jobs?.filter((x) => x.id !== id) });
    saved((n) => n + 1);
    requestAnimationFrame(() =>
      draftList.current?.scrollIntoView({ block: "nearest" }),
    );
  }
  function review(job: Job, quick = false) {
    if (isUpdate(job) && job.result) {
      revise({
        text: job.explanation || "",
        target: proposal(job),
        quick,
        queued: { id: job.id, doc: job.result },
        payment: matches.get(job.id),
      });
    } else if (suggestAttach(job)) pick(job);
    else if (job.result) edit(merged(job));
  }
  async function direct(job: Job) {
    if (isUpdate(job)) {
      review(job, true);
      return;
    }
    if (!job.result || suggestAttach(job)) return;
    if (job.result.document === "unknown") return review(job);
    const doc = merged(job);
    const audit = visitReview(job.result, matches.get(job.id));
    if (audit && (audit.conflict || audit.incomplete)) return edit(doc);
    const { event, errors } = parseDraft(job.draft ?? startDraft(doc));
    if (
      Object.keys(errors).length ||
      job.result.clarification ||
      car.ledger.items.some(
        (x) =>
          x.date === event.date &&
          (x.paid === event.paid || x.paid === charge(doc)),
      ) ||
      odometerWarning(event, car.ledger.items) ||
      (matches.has(job.id) &&
        (doc.paid !== job.result.paid || doc.date !== job.result.date))
    ) {
      edit(doc);
      return;
    }
    await rpc("apply", { j: job.id, entry: { ...event, id: job.id } });
    completed(job.id);
    await reload();
  }
  const [matching, pick] = useState<Job>();
  const known = new Set(chat.threads.flatMap((t) => t.turns.map((x) => x.id)));
  const ids = new Set(chat.current.turns.map((t) => t.id));
  const all = (state?.jobs ?? []).map((j) => {
    const { id, text } = unpack(j.explanation);
    return { ...j, turn: id, explanation: text };
  });
  const unassigned = all.filter((j) => !known.has(j.turn));
  const jobs = all.filter(
    (j) => ids.has(j.turn) || (others && !known.has(j.turn)),
  );
  function attachment(job: Job) {
    return attachmentStatus(
      job,
      isUpdate(job)
        ? !proposal(job)
        : !!(job.attach || job.result?.action === "attach") &&
            !suggestedEntry(candidates(job)),
    );
  }
  useEffect(() => {
    for (const t of chat.current.turns) {
      if (!t.photos) continue;
      const group = all.filter((j) => j.turn === t.id);
      if (!group.length) {
        if (state?.jobs && t.answer?.startsWith("Чернеток на перевірку"))
          chat.update(t.id, { answer: "Чернетки опрацьовано" });
        continue;
      }
      const task =
        [
          ...new Set(
            group.flatMap((j) =>
              j.result
                ? [
                    [j.result.kind, j.result.action, ...(j.result.fields ?? [])]
                      .filter(Boolean)
                      .join(" "),
                  ]
                : [],
            ),
          ),
        ]
          .join("; ")
          .slice(0, 200) || t.task;
      const ready = group.filter(
        (j) => j.state === "review" && j.result?.document !== "unknown",
      ).length;
      const answer = [
        "Чернеток на перевірку · " + ready,
        ...group.map((j) => attachment(j).text),
      ].join(". ");
      if (task !== t.task || answer !== t.answer)
        chat.update(t.id, { task, answer });
    }
  }, [state]);
  useEffect(() => {
    setSending(busy);
    return () => setSending(false);
  }, [busy]);
  const waiting = jobs.some(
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
    if (busy || seed || revision) return;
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
  }, [busy, seed, matching, waiting, revision]);
  // Reuse the job id when delivery succeeded but the network dropped the response.
  const submission = useRef<string | null>(null);
  const [scope, showScope] = useState<"auto" | "review" | "duplicates" | "all">(
    "auto",
  );
  const [limit, more] = useState(15);
  const [bankRows, setBank] = bank;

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
  const [filter, filterBy] = useState("");
  const [checked, check] = useState<string[]>([]);
  const [reviewing, reviewBatch] = useState(false);
  const duplicate = duplicateCheck(bankRows, car.ledger.items);
  const available = bankRows.filter((r) => !used.has(r));
  const suggested = available.filter((r) => r.category && !r.hidden);
  const uncertain = (r: Debit) => !!r.suggested || r.category === "За описом";
  const scopes = {
    auto: suggested,
    review: suggested.filter((r) => uncertain(r) && !duplicate(r)),
    duplicates: suggested.filter(duplicate),
    all: available,
  };
  const query = filter.trim();
  const found = paymentSearch(query);
  const candidatesBank = (
    scope === "auto" && query ? available : scopes[scope]
  ).filter(found);
  const eligible = (r: Debit) => !!r.category && !duplicate(r);
  const chosen = available.filter((r) => checked.includes(r.id) && eligible(r));
  const selectable = candidatesBank.filter(
    (r) =>
      eligible(r) && !r.suggested && r.category !== "За описом" && !r.hidden,
  );
  const batchSum =
    chosen.reduce((sum, r) => sum + Math.round(r.paid * 100), 0) / 100;
  function resetBankControls() {
    showScope("auto");
    check([]);
    filterBy("");
    more(15);
    reviewBatch(false);
  }
  async function commitBatch() {
    if (!chosen.length || chosen.length > 500 || waiting || !state) return;
    const ids = new Set(chosen.map((r) => r.id));
    await saveBatch(chosen.map(seedDebit));
    setBank((prev) => prev.filter((r) => !ids.has(r.id)));
    resetBankControls();
  }
  const bankSeed = bankRows.find((r) => r.id === seed?.id);
  const removeRow = (id: string) =>
    setBank((prev) => prev.filter((r) => r.id !== id));
  function merged(job: Job) {
    const r = matches.get(job.id);
    return {
      ...job.result!,
      id: job.id,
      ...(job.result?.kind === "visit" && !job.result.date && !r
        ? { date: "" }
        : {}),
      ...(r
        ? {
            source: r.bank || "Картка",
            date: r.date,
            paid: expenseAmount(job.result!, r.paid),
          }
        : {}),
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
    // Attached images must reach the multimodal planner before any record picker.
    const images = files.filter((f) => !statement(f));
    if (editingDocument(text, !!files.length, images.length)) {
      if (files.filter(statement).length > 4)
        throw Error("Додайте до чотирьох виписок.");
      revise({ text, files });
      return;
    }
    if (!files.length) {
      await search();
      return;
    }
    if (images.length > 8) throw Error("Додайте до восьми фото за раз.");
    if (images.length && !state?.paired)
      throw Error("Для фото прив’яжіть сервер.");
    if (files.filter(statement).length > 4)
      throw Error("Додайте до чотирьох виписок за раз.");
    let rows: Debit[] = [];
    for (const f of files.filter(statement)) {
      try {
        rows = mergeDebits(rows, await readBank(f));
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
    if (mergeDebits(bankRows, rows).length > 5000)
      throw Error("У чаті може бути до 5 000 списань. Зменште період виписки.");
    const photos: string[] = [];
    for (const file of images) photos.push(await encode(file));
    let detail = "";
    if (rows.length) {
      describe("Аналізую ознаки платежів…");
      const ai = await classify(rows, state?.paired ? bankSemantic : undefined);
      rows = ai.rows;
      detail =
        ai.count === 0
          ? "Локальний відбір"
          : ai.success === ai.count
            ? "Codex CLI · аналіз знеособлених ознак"
            : ai.success
              ? "Частковий аналіз Codex · решта локально"
              : "Локальний відбір · Codex недоступний";
      describe(detail);
    }
    if (images.length) {
      const j = (submission.current ??= crypto.randomUUID());
      const data = await rpc("submit", {
        j,
        mode: "auto",
        photos,
        entry: { explanation: pack(chat.current.turns, text, j) },
      });
      if (!data.jobs?.some((job) => job.id === j))
        throw Error("Перевірте чергу.");
      void wake(client);
    }
    const period =
      rows.length &&
      !images.length &&
      text.trim() &&
      state?.paired &&
      /період|місяц|тижд|року|квартал|торік|минул|від |з [0-9]/iu.test(text)
        ? await bankPlan(text)
        : plan(text);
    const picked = selectDebits(rows, text, period);
    setBank((prev) => mergeDebits(prev, picked));
    resetBankControls();
    saved(0);
    chat.add({
      id: images.length ? submission.current! : crypto.randomUUID(),
      text,
      time: Date.now(),
      files: files.length,
      photos: images.length,
      answer: images.length
        ? "Надіслано на обробку"
        : "Прочитано списань · " + picked.length + " · " + detail,
    });
    submission.current = null;
    clearSearch();
    change([]);
    type("");
    more(15);
  }
  const status = state?.online
    ? "AI-сервер на зв’язку"
    : "AI-сервер тимчасово недоступний. Фото залишаться в черзі.";
  const hasRows = jobs.length + bankRows.length > 0;
  const dateLabel = (s?: string) =>
    s?.match(/^\d{4}-\d{2}-\d{2}$/) ? s.split("-").reverse().join(".") : s;
  const money = (v?: number | null) =>
    v == null
      ? "—"
      : v.toLocaleString("uk-UA", { minimumFractionDigits: 2 }) + " ₴";
  return (
    <>
      {revision && (
        <DocRevision
          request={revision}
          car={car}
          journal={journal}
          client={client}
          save={save}
          close={(saved) => {
            if (saved) {
              if (revision.queued) {
                completed(revision.queued.id);
                void reload();
              } else if (revision.payment) removeRow(revision.payment.id);
              else {
                change([]);
                type("");
              }
            }
            revise(undefined);
          }}
        />
      )}
      <Stack
        inert={revision?.quick || undefined}
        className="inbox"
        spacing={1.5}
      >
        {state?.paired && (
          <Tooltip title={status}>
            <span className="presence" data-online={state.online} tabIndex={0}>
              ● {state.online ? "На зв’язку" : "Поза мережею"}
            </span>
          </Tooltip>
        )}
        {unassigned.length > 0 && (
          <Button onClick={() => showOthers(!others)}>
            {others ? "Сховати" : "Показати"} чернетки авто без чату ·{" "}
            {unassigned.length}
          </Button>
        )}
        {savedCount > 0 && (
          <Alert severity="success" role="status">
            Збережено · {savedCount}.{" "}
            {hasRows
              ? "Залишилося чернеток · " + (jobs.length + candidatesBank.length)
              : "Усі чернетки опрацьовано."}
          </Alert>
        )}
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
          <div className="draft-message">
            <div className="ai-name">
              <img src="./brand/mark.svg" alt="" />
              Відмітка <small>· AI</small>
            </div>
            <div ref={draftList} className="drafts surface">
              <Stack
                direction="row"
                alignItems="center"
                justifyContent="space-between"
                flexWrap="wrap"
              >
                <Typography variant="subtitle1" fontWeight={700}>
                  {scope === "all" || query ? "Результати" : "Чернетки"} ·{" "}
                  {jobs.length + candidatesBank.length}
                </Typography>
              </Stack>
              {!!bankRows.length && (
                <Stack spacing={1} sx={{ my: 1 }}>
                  <Typography variant="body2">
                    Можливі автовитрати · {suggested.length} з{" "}
                    {available.length} списань ·{" "}
                    {dateLabel(bankRows[bankRows.length - 1].date)} –{" "}
                    {dateLabel(bankRows[0].date)}
                  </Typography>
                  <Stack direction="row" gap={0.75} flexWrap="wrap">
                    {(
                      [
                        ["auto", "Автовитрати"],
                        ["review", "Уточнити"],
                        ["duplicates", "Можливі повтори"],
                        ["all", "Усі списання"],
                      ] as const
                    ).map(([key, label]) => (
                      <Chip
                        key={key}
                        label={label + " · " + scopes[key].length}
                        color={scope === key ? "primary" : "default"}
                        aria-pressed={scope === key}
                        onClick={() => {
                          showScope(key);
                          filterBy("");
                          more(15);
                        }}
                      />
                    ))}
                  </Stack>
                  {reviewGroups(candidatesBank.filter(eligible)).map(
                    ({ items, category }) => {
                      const ids = new Set(items.map((x) => x.id));
                      const next = [...new Set([...checked, ...ids])];
                      return (
                        <details key={items[0].id} className="payment">
                          <summary>
                            {category === "Шини"
                              ? "Аванс і можлива доставка шин"
                              : "Регулярні перекази · паркомісце?"}{" "}
                            · {items.length}
                          </summary>
                          {items.map((x) => (
                            <Typography
                              key={x.id}
                              variant="body2"
                              sx={{ overflowWrap: "anywhere" }}
                            >
                              {dateLabel(x.date)} · {x.name} · {money(x.paid)}
                            </Typography>
                          ))}
                          <Button
                            disabled={busy || waiting || next.length > 500}
                            onClick={() => {
                              setBank((prev) =>
                                prev.map((x) =>
                                  ids.has(x.id)
                                    ? {
                                        ...x,
                                        category,
                                        reason: "Категорію вибрано вручну",
                                      }
                                    : x,
                                ),
                              );
                              check(next);
                            }}
                          >
                            Вибрати як «{category}» для перевірки
                          </Button>
                        </details>
                      );
                    },
                  )}
                  <TextField
                    size="small"
                    type="search"
                    label={
                      scope === "auto" || scope === "all"
                        ? "Пошук у всіх списаннях"
                        : "Пошук у вибраній групі"
                    }
                    placeholder="Наприклад, 13.06 магазин 1 200,00"
                    value={filter}
                    onChange={(e) => {
                      filterBy(e.target.value);
                      more(15);
                    }}
                  />
                  <Stack
                    direction="row"
                    flexWrap="wrap"
                    gap={1}
                    alignItems="center"
                  >
                    <Button
                      size="small"
                      disabled={busy || waiting || !state || !selectable.length}
                      onClick={() =>
                        check(
                          [
                            ...new Set([
                              ...chosen.map((r) => r.id),
                              ...selectable.map((r) => r.id),
                            ]),
                          ].slice(0, 500),
                        )
                      }
                    >
                      Вибрати без повторів ({Math.min(500, selectable.length)})
                    </Button>
                    {!!chosen.length && (
                      <>
                        <Button
                          size="small"
                          disabled={busy}
                          color="inherit"
                          onClick={() => check([])}
                        >
                          Зняти вибір
                        </Button>
                        <Button
                          size="small"
                          disabled={busy || waiting || !state}
                          variant="contained"
                          onClick={() => reviewBatch(true)}
                        >
                          Перевірити {chosen.length} · {money(batchSum)}
                        </Button>
                      </>
                    )}
                  </Stack>
                  <Typography variant="caption">
                    До 500 за раз. Сумнівні операції виберіть окремо. Можливі
                    повтори звірте в редакторі. Виписка доступна до оновлення
                    сторінки.
                  </Typography>
                </Stack>
              )}
              <Dialog
                fullWidth
                maxWidth="sm"
                open={reviewing}
                onClose={busy ? undefined : () => reviewBatch(false)}
              >
                <DialogTitle>Імпорт у журнал · {car.vehicle_name}</DialogTitle>
                <DialogContent dividers>
                  <Typography variant="body2">
                    Перевірте кожне списання. Покупки на АЗС будуть звичайними
                    витратами без літрів пального.
                  </Typography>
                  {chosen.map((r) => (
                    <Stack
                      key={r.id}
                      direction="row"
                      gap={1}
                      alignItems="center"
                      sx={{
                        py: 1,
                        borderBottom: "1px solid",
                        borderColor: "divider",
                      }}
                    >
                      <Checkbox
                        checked
                        disabled={busy}
                        inputProps={{ "aria-label": "Вилучити з імпорту" }}
                        onChange={() =>
                          check(checked.filter((id) => id !== r.id))
                        }
                      />
                      <div
                        style={{
                          flex: 1,
                          overflowWrap: "anywhere",
                          minWidth: 0,
                        }}
                      >
                        {r.name}
                        <Typography display="block" variant="caption">
                          {dateLabel(r.date)} · {r.category} {r.bank}
                        </Typography>
                      </div>
                      <strong>{money(r.paid)}</strong>
                    </Stack>
                  ))}
                  {error && <Alert severity="error">{error}</Alert>}
                </DialogContent>
                <DialogActions sx={{ flexWrap: "wrap", gap: 1 }}>
                  <Button disabled={busy} onClick={() => reviewBatch(false)}>
                    Назад
                  </Button>
                  <Button
                    variant="contained"
                    disabled={!chosen.length || waiting || busy || !state}
                    onClick={() => act(commitBatch)}
                  >
                    Зберегти {chosen.length} · {money(batchSum)}
                  </Button>
                </DialogActions>
              </Dialog>
              {jobs.some((j) => j.result?.provider === "local") && (
                <Alert severity="warning">
                  Codex CLI недоступний для частини документів. Локальне
                  розпізнавання могло пропустити інструкції. Перевірте
                  запропоновані дії.
                </Alert>
              )}
              {waiting && (
                <Alert severity="info">
                  Обробляю фото й повідомлення. Чернетки з’являться тут.
                </Alert>
              )}
              <TableContainer
                sx={{
                  border: "1px solid",
                  borderColor: "divider",
                  borderRadius: 2,
                  maxHeight: "none",
                  "& td, & th": {
                    px: { xs: 0.75, sm: 1.5 },
                    overflowWrap: "anywhere",
                  },
                  "& td:nth-of-type(2)": { whiteSpace: "nowrap" },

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
                      <TableCell>Запис</TableCell>
                      <TableCell align="right">За документом</TableCell>
                      <TableCell align="right">Списання</TableCell>
                      <TableCell>Звірка</TableCell>
                      <TableCell align="right">Дії</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {jobs.map((job) => {
                      const r = matches.get(job.id),
                        d = job.draft,
                        v = job.result;
                      const existing = proposal(job);
                      const status = attachment(job);
                      const title =
                        d?.service ||
                        d?.station ||
                        d?.title ||
                        v?.visit?.service ||
                        v?.station ||
                        v?.title ||
                        sources[job.mode];
                      const audit = v && visitReview(v, r);
                      const payments = bankRows.filter(
                        (x) =>
                          x === r ||
                          (!used.has(x) &&
                            (x.date === v?.date ||
                              (v && x.paid === charge(v)) ||
                              x.paid === audit?.total ||
                              x.category)),
                      );
                      const delta =
                        r && v && charge(v) != null
                          ? Math.abs(
                              Math.round(charge(v)! * 100) -
                                Math.round(r.paid * 100),
                            ) / 100
                          : null;
                      const mismatch =
                        !!audit?.conflict ||
                        !!(r && v && (delta || (v.date && r.date !== v.date)));
                      return (
                        <TableRow key={job.id} hover>
                          <TableCell>
                            <div className="itemname">
                              <SymbolTile kind={v?.kind ?? "expense"} />
                              <div>
                                <strong>{title}</strong>
                                <Typography display="block" variant="caption">
                                  {[
                                    dateLabel(d?.date || v?.date || r?.date),
                                    status.text,
                                  ]
                                    .filter(Boolean)
                                    .join(" · ")}
                                </Typography>
                              </div>
                            </div>
                            {status.issue &&
                              !job.draft &&
                              job.generation != null && (
                                <Button
                                  size="small"
                                  disabled={busy || !!revision}
                                  onClick={() =>
                                    act(async () => {
                                      await rpc("retry", {
                                        j: job.id,
                                        entry: { generation: job.generation },
                                      });
                                      void wake(client);
                                    })
                                  }
                                >
                                  Повторити · {status.label}
                                </Button>
                              )}
                            {v && job.state === "review" && (
                              <Typography component="div" variant="caption">
                                {v.provider === "codex"
                                  ? "Codex CLI"
                                  : v.provider === "local"
                                    ? "Локальне розпізнавання"
                                    : ""}
                                {isUpdate(job) && (
                                  <div>
                                    {v.action === "edit_attach"
                                      ? "Оновити й прикріпити фото"
                                      : "Оновити запис"}{" "}
                                    ·{" "}
                                    {existing
                                      ? [
                                          existing.station ||
                                            existing.visit?.service ||
                                            existing.category,
                                          dateLabel(existing.date),
                                          money(existing.paid),
                                        ].join(" · ")
                                      : "Уточнити збіг"}
                                  </div>
                                )}
                                {audit && (
                                  <div>
                                    <strong>
                                      За актом · {money(audit.total)}
                                    </strong>
                                    <div>
                                      Роботи ({audit.labor.length}) ·{" "}
                                      {money(audit.work)}
                                    </div>
                                    <div>
                                      Деталі ({audit.parts.length}) ·{" "}
                                      {money(audit.materials)}
                                    </div>
                                    <div>
                                      Дата акта ·{" "}
                                      {dateLabel(v.date) || "не вказана"}
                                    </div>
                                    <div>
                                      Сплачено за документом · {money(v.paid)}
                                    </div>
                                    {r && (
                                      <div>
                                        Банк · {dateLabel(r.date)} ·{" "}
                                        {money(r.paid)}
                                      </div>
                                    )}
                                    {audit.incomplete && (
                                      <Typography
                                        variant="caption"
                                        color="warning.main"
                                        component="div"
                                      >
                                        Дані неповні. Перевірте дату, позиції та
                                        фактичну оплату.
                                      </Typography>
                                    )}
                                    {!!audit.paidDifference && (
                                      <div>
                                        Різниця між актом і зазначеною оплатою ·{" "}
                                        {money(Math.abs(audit.paidDifference))}
                                      </div>
                                    )}
                                    {!!audit.bankDifference && (
                                      <div>
                                        Банк{" "}
                                        {audit.bankDifference > 0
                                          ? "списав більше"
                                          : "списав менше"}{" "}
                                        за суму акта на{" "}
                                        {money(Math.abs(audit.bankDifference))}
                                      </div>
                                    )}
                                    {audit.dateConflict && (
                                      <div>
                                        Дата платежу відрізняється від дати
                                        акта.
                                      </div>
                                    )}
                                    {!r && bankRows.length > 0 && (
                                      <div>
                                        Платіж не прив’язано. Перевірте виписку.
                                      </div>
                                    )}
                                    <details>
                                      <summary>
                                        Роботи, деталі та рекомендації
                                      </summary>
                                      <strong>Роботи</strong>
                                      {audit.labor.map((line, i) => (
                                        <div key={i}>
                                          {line.name} · {money(line.amount_uah)}
                                        </div>
                                      ))}
                                      <strong>Деталі</strong>
                                      {audit.parts.map((line, i) => (
                                        <div key={i}>
                                          {line.name} {line.quantity}{" "}
                                          {line.unit} · {money(line.amount_uah)}
                                        </div>
                                      ))}
                                      <strong>Рекомендації та примітки</strong>
                                      {audit.notes.length ? (
                                        audit.notes.map((note, i) => (
                                          <div key={i}>{note}</div>
                                        ))
                                      ) : (
                                        <div>Не вказано</div>
                                      )}
                                    </details>
                                  </div>
                                )}
                                {v.kind === "fuel" && (
                                  <div>
                                    {[
                                      v.fuel_type,
                                      v.liters && v.liters + " л",
                                      v.gross_uah &&
                                        "До знижки " + money(v.gross_uah),
                                    ]
                                      .filter(Boolean)
                                      .join(" · ")}
                                  </div>
                                )}
                                {documentWarning(
                                  v.clarification,
                                  !!bankRows.length,
                                ) && (
                                  <div>
                                    {documentWarning(
                                      v.clarification,
                                      !!bankRows.length,
                                    )}
                                  </div>
                                )}
                                {charge(v) !== v.paid && (
                                  <div>
                                    Чек {money(charge(v))} · пальне{" "}
                                    {money(v.paid)}
                                    {v.paid != null &&
                                      " · інші товари " +
                                        money(
                                          (charge(v)! * 100 - v.paid * 100) /
                                            100,
                                        )}
                                  </div>
                                )}
                                {!isUpdate(job) &&
                                  v.date &&
                                  v.paid != null &&
                                  car.ledger.items.some(
                                    (e) =>
                                      e.date === v.date &&
                                      (e.paid === v.paid ||
                                        e.paid === charge(v)),
                                  ) && (
                                    <div>
                                      Можливий повтор · звірте з журналом
                                    </div>
                                  )}
                              </Typography>
                            )}
                            {v && payments.length > 0 && !d && (
                              <details className="payment">
                                <summary>
                                  {r ? "Виписка · " + r.name : "Звірити платіж"}
                                </summary>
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
                              </details>
                            )}
                            {r &&
                              v &&
                              ((charge(v) != null && charge(v) !== r.paid) ||
                                (v.date && v.date !== r.date)) && (
                                <Typography
                                  color="warning.main"
                                  variant="caption"
                                  display="block"
                                >
                                  {charge(v) !== v.paid
                                    ? "Списання не збігається з чеком. Перевірте платіж, до журналу піде тільки пальне."
                                    : "Є розбіжність. Для нового запису візьмемо дату й суму з виписки."}
                                </Typography>
                              )}
                          </TableCell>
                          <TableCell align="right">
                            {d ? d.paid + " ₴" : money(v?.paid)}
                          </TableCell>
                          <TableCell
                            align="right"
                            className={mismatch ? "diff" : "matched"}
                          >
                            {money(r?.paid)}
                          </TableCell>
                          <TableCell>
                            <span
                              className={
                                "state " +
                                (mismatch
                                  ? "pending"
                                  : !r || !v?.date || delta === null
                                    ? "info"
                                    : "")
                              }
                            >
                              {mismatch
                                ? audit?.conflict
                                  ? "Звірити акт"
                                  : delta
                                    ? "Різниця " + money(delta)
                                    : "Інша дата"
                                : audit?.incomplete
                                  ? "Уточнити дані"
                                  : r && v?.date && delta === 0
                                    ? "Збігається"
                                    : isUpdate(job)
                                      ? existing
                                        ? "Знайдено"
                                        : "Уточнити"
                                      : job.state === "review"
                                        ? "Звірити"
                                        : labels[job.state]}
                            </span>
                          </TableCell>
                          <TableCell align="right">
                            <div className="draft-actions">
                              {job.state === "review" &&
                                (isUpdate(job) || !suggestAttach(job)) && (
                                  <Tooltip title="Підтвердити й зберегти" arrow>
                                    <span>
                                      <Button
                                        className="draft-save"
                                        aria-label="Підтвердити й зберегти"
                                        disabled={
                                          busy ||
                                          !!revision ||
                                          (isUpdate(job) && !existing)
                                        }
                                        onClick={() => act(() => direct(job))}
                                      >
                                        <Check />
                                      </Button>
                                    </span>
                                  </Tooltip>
                                )}
                              {(job.state === "review" ||
                                job.state === "failed") && (
                                <>
                                  <Button
                                    size="small"
                                    disabled={busy}
                                    title={
                                      isUpdate(job)
                                        ? "Переглянути зміни"
                                        : suggestAttach(job)
                                          ? "Звірити наявний запис"
                                          : "Редагувати"
                                    }
                                    aria-label={
                                      isUpdate(job)
                                        ? "Переглянути зміни"
                                        : suggestAttach(job)
                                          ? "Звірити наявний запис"
                                          : "Редагувати"
                                    }
                                    onClick={() => review(job)}
                                  >
                                    {isUpdate(job) ? (
                                      <Pencil />
                                    ) : suggestAttach(job) ? (
                                      <Attach />
                                    ) : (
                                      <Pencil />
                                    )}
                                  </Button>
                                  {!isUpdate(job) &&
                                    !job.attach &&
                                    v &&
                                    job.state === "review" && (
                                      <Button
                                        size="small"
                                        disabled={busy}
                                        aria-label={
                                          suggestAttach(job)
                                            ? "Створити окремий запис"
                                            : "Прикріпити"
                                        }
                                        title={
                                          suggestAttach(job)
                                            ? "Створити окремий запис"
                                            : "Прикріпити"
                                        }
                                        onClick={() =>
                                          suggestAttach(job)
                                            ? edit(merged(job))
                                            : pick(job)
                                        }
                                      >
                                        {suggestAttach(job) ? (
                                          <FilePlus />
                                        ) : (
                                          <Attach />
                                        )}
                                      </Button>
                                    )}
                                </>
                              )}
                              <Button
                                color="inherit"
                                title="Відхилити"
                                aria-label="Відхилити"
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
                                <X />
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                    {candidatesBank.slice(0, limit).map((r) => (
                      <TableRow
                        hover
                        key={r.id}
                        selected={checked.includes(r.id) && eligible(r)}
                      >
                        <TableCell>
                          <div className="itemname">
                            <Checkbox
                              size="small"
                              sx={{ p: 0.25 }}
                              inputProps={{ "aria-label": "Вибрати " + r.name }}
                              disabled={
                                busy ||
                                waiting ||
                                !state ||
                                !eligible(r) ||
                                (!checked.includes(r.id) &&
                                  chosen.length >= 500)
                              }
                              checked={checked.includes(r.id) && eligible(r)}
                              onChange={(_, on) =>
                                check(
                                  on
                                    ? [...checked, r.id]
                                    : checked.filter((id) => id !== r.id),
                                )
                              }
                            />
                            <div>
                              <strong>{r.name}</strong>
                              <Typography display="block" variant="caption">
                                {dateLabel(r.date)} · {r.category || "Інше"} ·
                                {r.bank || "Виписка"} {r.time}
                                {r.reason && (
                                  <span style={{ display: "block" }}>
                                    {r.reason}
                                  </span>
                                )}
                              </Typography>
                            </div>
                          </div>
                          {!duplicate(r) && (!r.category || uncertain(r)) && (
                            <TextField
                              select
                              size="small"
                              value=""
                              disabled={busy || waiting || !state}
                              sx={{ width: "100%", maxWidth: 240, my: 0.5 }}
                              slotProps={{
                                select: { native: true },
                                htmlInput: {
                                  "aria-label": "Категорія платежу " + r.name,
                                },
                              }}
                              onChange={(e) => {
                                const category = e.target.value;
                                if (!category) return;
                                setBank((prev) =>
                                  prev.map((x) =>
                                    x.id === r.id
                                      ? {
                                          ...x,
                                          category,
                                          reason: "Категорію вибрано вручну",
                                          suggested: true,
                                        }
                                      : x,
                                  ),
                                );
                              }}
                            >
                              <option value="">Вказати категорію…</option>
                              {[
                                "Аксесуари",
                                "Догляд за авто",
                                "Шини",
                                "Паркування",
                                "Запчастини",
                                "Обслуговування",
                                "Автомийка",
                                "Страхування",
                                "АЗС",
                                "Інше",
                              ].map((c) => (
                                <option key={c} value={c}>
                                  {c}
                                </option>
                              ))}
                            </TextField>
                          )}
                          <Button
                            size="small"
                            startIcon={<FilePenLine size={14} />}
                            disabled={busy || waiting}
                            onClick={() =>
                              revise({
                                text: "Онови суму та банк за випискою",
                                payment: r,
                              })
                            }
                          >
                            Звірити із записом
                          </Button>
                          {duplicate(r) && (
                            <Typography color="warning.main" variant="caption">
                              Можливий повтор
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell align="right">—</TableCell>
                        <TableCell align="right" className="matched">
                          {money(r.paid)}
                        </TableCell>
                        <TableCell>
                          <span className="state info">
                            {r.suggested || r.category === "За описом"
                              ? "Уточнити"
                              : "З виписки"}
                          </span>
                        </TableCell>
                        <TableCell align="right">
                          <Button
                            size="small"
                            disabled={busy || waiting || !state}
                            title="Редагувати"
                            aria-label="Редагувати"
                            onClick={() => edit(seedDebit(r))}
                          >
                            <Pencil />
                          </Button>
                          <Button
                            size="small"
                            disabled={busy || waiting}
                            color="inherit"
                            title="Пропустити"
                            aria-label="Пропустити"
                            onClick={() => removeRow(r.id)}
                          >
                            <X />
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
              {!candidatesBank.length && !jobs.length && (
                <Typography>
                  Збігів немає. Змініть пошук або відкрийте всі списання.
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
                      resetBankControls();
                      setBank([]);
                      link({});
                    }
                  }}
                >
                  Прибрати виписку
                </Button>
              )}
            </div>
          </div>
        )}
        <Stack
          className="composer"
          onPaste={(e) => {
            const pasted = Array.from(e.clipboardData.files).filter((f) =>
              f.type.startsWith("image/"),
            );
            if (!pasted.length) return;
            e.preventDefault();
            if (!busy) change([...files, ...pasted]);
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
            minRows={1}
            maxRows={5}
            placeholder="Напишіть, вставте фото або додайте файл…"
            inputProps={{ maxLength: 600, "aria-label": "Повідомлення" }}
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
          <div className="compose-actions">
            <Button
              component="label"
              aria-label="Додати файли"
              title="Додати файли"
              disabled={busy}
            >
              <Paperclip size={19} />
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
              aria-label="Надіслати"
              variant="contained"
              disabled={busy || (!files.length && !text.trim())}
              onClick={() => act(send)}
            >
              {busy ? "…" : <ArrowUp size={20} />}
            </Button>
          </div>
          {analysis && (busy || bankRows.length > 0) && (
            <Typography role="status" variant="caption">
              {analysis}
            </Typography>
          )}
          <Typography variant="caption" color="text.secondary">
            До 8 фото · Виписка CSV, XLSX або текстовий PDF. Фото й текст запиту
            отримує OpenAI. Виписки залишаються у браузері. Codex отримує
            знеособлені ознаки платежів без імен, дат і точних сум.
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
                              completed(matching.id);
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
                  {seed.note} {jobs.find((x) => x.id === seed.id)?.explanation}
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
            completed(seed.id);
            await reload();
          }}
        />
      )}
    </>
  );
}
