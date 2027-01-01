import { parseDraft } from "./eventDraft";
import { odometerWarning } from "./odometer";
import { photoMatches, suggested, type PhotoPlan } from "./match";
import { useState, useEffect, useRef } from "react";
import {
  Alert,
  Button,
  Stack,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  TextField,
  Typography,
  LinearProgress,
} from "@mui/material";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Journal, PhotoSet } from "./journal";
import type { Expense, Vehicle } from "./types";
import { editPrompt, matchTitles, propose } from "./documentEdit";
import { Thumbnails } from "./DocumentPhotos";
import { encode } from "./documentImage";
import { readBank, statement } from "./statement";
import { charge, documentWarning, mergeDebits, type Debit } from "./bank";
import EventEditor from "./EventEditor";
import { wake } from "./wake";
export type Revision = {
  quick?: boolean;
  text: string;
  files?: File[];
  target?: Expense;
  payment?: Debit;
  images?: string[];
  queued?: { id: string; doc: PhotoPlan };
};
type Job = {
  id: string;
  state: string;
  explanation?: string;
  result?: Expense;
};
async function scan(
  client: SupabaseClient,
  car: string,
  photos: string[],
  explanation: string,
  signal: AbortSignal,
) {
  const j = crypto.randomUUID();
  const marker = "[" + j.slice(0, 12) + "] " + explanation;
  const ids = new Set<string>([j]);
  try {
    for (let i = 0; i < 145 && !signal.aborted; i++) {
      const { data, error } = await client.rpc("ai_tasks", {
        op: i ? "list" : "submit",
        car,
        ...(!i
          ? {
              j,
              mode: "auto",
              photos,
              entry: { attach: true, explanation: marker },
            }
          : {}),
      });
      if (error || !data?.paired)
        throw Error(
          "Черга недоступна або переповнена. Перевірте підключення й незавершені документи.",
        );
      const jobs = (data.jobs as Job[]).filter(
        (x) => x.id === j || x.explanation === marker,
      );
      jobs.forEach((x) => ids.add(x.id));
      if (!jobs.length || jobs.some((x) => x.state === "failed"))
        throw Error(
          "Не вдалося розпізнати документ. Перевірте фото й повторіть спробу.",
        );
      if (jobs.every((x) => x.result && x.state === "review"))
        return jobs.map((x) => x.result!);
      if (i % 3 === 0 && jobs.some((x) => x.state === "queued"))
        void wake(client);
      await new Promise((r) => setTimeout(r, 2000));
    }
    throw Error("Час очікування вичерпано. Спробуйте ще раз.");
  } finally {
    for (const id of ids)
      await client.rpc("ai_tasks", { op: "cancel", car, j: id }).then(() => {});
  }
}
type Props = {
  request: Revision;
  car: Vehicle;
  client: SupabaseClient;
  journal: Journal;
  save: (e: Expense) => Promise<void>;
  close: (saved: boolean) => void;
};
export default function DocRevision({
  request,
  car,
  client,
  journal,
  save,
  close,
}: Props) {
  const [rows, setRows] = useState<Expense[]>([]),
    [filter, search] = useState(""),
    [error, fail] = useState(""),
    [phase, status] = useState("Шукаю запис…");
  const [base, select] = useState<Expense>(),
    [images, show] = useState<string[]>([]),
    [payments, bank] = useState<Debit[]>([]),
    [docs, result] = useState<Expense[]>([]),
    [review, setReview] = useState<ReturnType<typeof propose>>();
  const control = useRef<AbortController | null>(null);
  const files = request.files || [],
    text = request.text,
    vehicle = car.vehicle_id;
  const queued = request.queued;
  const attach = queued?.doc.action === "edit_attach";
  const [pool, setPool] = useState<Expense[]>([]);
  const [pending, setPending] = useState<Expense>();
  const [proof, setProof] = useState<PhotoSet>();
  function prepare(row: Expense, documents: Expense[], pay?: Debit) {
    const next = propose(
      row,
      documents,
      text,
      queued ? undefined : pay,
      queued?.doc.fields,
    );
    const warning = documentWarning(queued?.doc.clarification, !!pay);
    if (warning) next.warnings.push(warning);
    if (queued && pay && pay.paid !== charge(queued.doc))
      next.warnings.push(
        "Списання " +
          pay.paid +
          " ₴ відрізняється від суми документа. Перевірте суму.",
      );
    setReview(next);
    status("");
  }
  async function start(target?: Expense, manual = false) {
    control.current?.abort();
    const task = (control.current = new AbortController());
    fail("");
    status("Шукаю запис…");
    try {
      const all = car.ledger.items;
      if (!target) {
        const names = await journal.titles(
          vehicle,
          all.map((x) => x.id),
        );
        if (task.signal.aborted) return;
        if (queued) {
          const candidates = all.map((x) => ({
            ...x,
            title: names.get(x.id) || x.title,
          }));
          setPool(
            candidates.filter((x) =>
              queued.doc.kind === "fuel"
                ? x.kind === "fuel"
                : x.kind !== "mileage",
            ),
          );
          const matches = photoMatches(candidates, queued.doc);
          if (
            !manual &&
            queued.doc.target &&
            suggested(matches) &&
            matches[0].reasons.includes("точна назва")
          )
            return start(matches[0].row);

          setRows(matches.slice(0, 5).map((x) => x.row));
          status("");
          return;
        }
        const matches = matchTitles(all, names, text);
        setRows(matches);
        if (
          matches[0]?.score >= 10000 &&
          matches[0].score !== matches[1]?.score
        )
          target = matches[0];
        else {
          status("");
          return;
        }
      }
      const [row] = await journal.page(vehicle, [target]);
      if (!row || !row.version || row.version !== target.version)
        throw Error("Запис змінився. Оновіть журнал.");
      if (task.signal.aborted) return;
      select(row);
      if (queued) {
        const [photos, original] = await Promise.all([
          journal.photos(vehicle, queued.id),
          journal.readPhotos(vehicle, row.id),
        ]);
        if (task.signal.aborted) return;
        if (!photos.length) throw Error("Фото вже недоступне. Оновіть чергу.");
        show(photos);
        setProof(original);
        prepare(row, [queued.doc], request.payment);
        return;
      }
      if (
        files.filter(statement).length > 4 ||
        files.filter((f) => !statement(f)).length > 8
      )
        throw Error("Додайте до чотирьох виписок і восьми фото.");
      let debits: Debit[] = request.payment ? [request.payment] : [];
      for (const f of files.filter(statement))
        debits = mergeDebits(debits, await readBank(f));
      if (files.some(statement) && !debits.length)
        throw Error("У виписці немає доступних списань.");
      const incoming =
        request.images ||
        (await Promise.all(files.filter((f) => !statement(f)).map(encode)));
      const snapshot = await journal.readPhotos(vehicle, row.id);
      if (task.signal.aborted) return;
      setProof(snapshot);
      const photos = incoming.length
        ? incoming
        : !debits.length || /фото|акт |вкладен|прикріп|запчаст/i.test(text)
          ? snapshot.images
          : [];
      show(photos);
      if (photos.length > 8) throw Error("Виберіть до восьми фото.");
      if (!photos.length && !debits.length)
        throw Error(
          "До запису не прикріплено фото. Додайте фото або виписку до повідомлення.",
        );
      status("Розпізнаю позиції документа. Запис у журналі ще не змінено.");
      const documents = photos.length
        ? await scan(
            client,
            vehicle,
            photos,
            editPrompt(text, row),
            task.signal,
          )
        : [];
      if (task.signal.aborted) return;
      result(documents);
      if (debits.length && !request.payment) {
        const date = documents[0]?.date || row.date;
        bank(
          debits.sort(
            (a, b) => Number(b.date === date) - Number(a.date === date),
          ),
        );
        status("");
        return;
      }
      prepare(row, documents, request.payment);
    } catch (e) {
      if (!task.signal.aborted) {
        status("");
        setQuick(false);
        fail(
          e instanceof Error && /[іїа-я]/i.test(e.message)
            ? e.message
            : "Не вдалося звірити документи. Повторіть спробу.",
        );
      }
    }
  }
  useEffect(() => {
    void start(request.target);
    return () => control.current?.abort();
  }, []);
  const visible = payments.filter((x) =>
    [x.name, x.date, x.paid, x.bank]
      .join(" ")
      .toLowerCase()
      .includes(filter.toLowerCase().replace(",", ".")),
  );
  const committed = useRef(false),
    deferred = useRef(false);
  async function finish(entry: Expense) {
    if (!queued) return;
    // The existing queue only accepts visit attachments on workshop visits.
    const separate =
      attach && queued.doc.kind === "visit" && entry.kind !== "visit";
    if (separate) {
      const current = await journal.readPhotos(vehicle, entry.id);
      const additions = images.filter((img) => !current.images.includes(img));
      if (additions.length) {
        if (current.revision !== proof?.revision)
          throw Error("Вкладення змінилися.");
        await journal.savePhotos(
          vehicle,
          entry.id,
          current.revision,
          current.images.map((_, i) => i),
          additions,
        );
      }
    }
    const { data, error } = await client.rpc("ai_tasks", {
      op: attach && !separate ? "attach" : "cancel",
      car: vehicle,
      j: queued.id,
      entry: { id: entry.id, version: entry.version + 1 },
    });
    if (error || !data?.paired)
      throw Error("Перевірте підключення або версію запису.");
  }
  async function commit(e: Expense) {
    if (!base) throw Error("Запис недоступний.");

    if (e.id !== base.id || e.version !== base.version || committed.current)
      throw Error("Повторіть звірку.");
    if (
      proof &&
      proof.images === images &&
      (await journal.readPhotos(vehicle, base.id)).revision !== proof.revision
    )
      throw Error("Документи змінилися. Повторіть звірку.");
    if (
      queued &&
      e.kind !== base.kind &&
      !(base.kind === "expense" && e.kind === "parts")
    )
      throw Error("Збережіть початковий тип запису.");
    await journal.assertVersion(vehicle, base);
    await save({ ...e, vehicleId: vehicle });
    if (queued)
      try {
        await finish(e);
      } catch {
        deferred.current = true;
        setPending(e);
        return;
      }
    committed.current = true;
  }
  const [quick, setQuick] = useState(!!request.quick && !!request.target);
  const started = useRef(false);
  useEffect(() => {
    if (!quick || !review || !base || started.current) return;
    started.current = true;
    const { event, errors } = parseDraft(review.draft, base);
    if (
      review.warnings.length ||
      Object.keys(errors).length ||
      event.kind !== base.kind ||
      odometerWarning(event, car.ledger.items, base)
    ) {
      setQuick(false);
      return;
    }
    void commit(event)
      .then(() => {
        if (!deferred.current) close(true);
      })
      .catch((e) => {
        setReview({
          ...review,
          warnings: [
            ...review.warnings,
            e instanceof Error ? e.message : "Не вдалося зберегти.",
          ],
        });
        setQuick(false);
      });
  }, [quick, review, base]);
  if (quick && !pending && !error)
    return (
      <Alert severity="info" role="status">
        Зберігаю зміни…
      </Alert>
    );
  if (pending)
    return (
      <Dialog open>
        <DialogTitle>Зміни запису збережено</DialogTitle>
        <DialogContent>
          {attach
            ? "Не вдалося підтвердити прикріплення фото."
            : "Не вдалося закрити чернетку."}{" "}
          Повторна спроба не змінить поля запису.
          {error && <Alert severity="warning">{error}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => close(false)}>Закрити</Button>
          <Button
            onClick={async () => {
              try {
                await finish(pending);
                close(true);
              } catch {
                fail(
                  "Не вдалося завершити операцію. Оновіть журнал і перевірте вкладення.",
                );
              }
            }}
          >
            Повторити
          </Button>
        </DialogActions>
      </Dialog>
    );
  if (review && base)
    return (
      <EventEditor
        initial={base}
        car={car}
        draft={review.draft}
        revisionPreview
        attachments={
          <Stack spacing={1} sx={{ mb: 2 }}>
            {queued && (
              <Button
                onClick={() => {
                  setReview(undefined);
                  select(undefined);
                  void start(undefined, true);
                }}
              >
                Вибрати інший запис
              </Button>
            )}
            <Alert severity="info">
              Зміни до «{base.title}» · {base.date}. Сплачено у журналі{" "}
              {base.paid ?? "—"} ₴ → у чернетці {review.draft.paid || "—"} ₴.
              Перевірте позиції перед підтвердженням.
            </Alert>
            {review.warnings.map((w) => (
              <Alert key={w} severity="warning">
                {w}
              </Alert>
            ))}
            {!!images.length && (
              <>
                <Typography variant="caption">
                  Документи для звірки · натисніть для збільшення
                </Typography>
                <Thumbnails images={images} />
              </>
            )}
            {!!proof?.images.length && proof.images !== images && (
              <>
                <Typography variant="caption">
                  Уже прикріплено до запису
                </Typography>
                <Thumbnails images={proof.images} />
              </>
            )}
            {images.length > 0 && proof?.images !== images && (
              <Typography variant="caption">
                {attach
                  ? "Після підтвердження додамо ці фото до запису. Попередні вкладення збережуться."
                  : "Нові фото використано для звірки. Вкладення запису залишаться без змін."}
              </Typography>
            )}
          </Stack>
        }
        onClose={() => {
          if (!deferred.current) close(committed.current);
        }}
        onSave={commit}
      />
    );
  return (
    <Dialog open fullWidth onClose={() => close(false)}>
      <DialogTitle>Звірити запис із документом</DialogTitle>
      <DialogContent>
        <Stack spacing={1.5}>
          {base && (
            <strong>
              {base.title} · {base.date} · {base.paid} ₴
            </strong>
          )}
          {phase && (
            <>
              <LinearProgress />
              {phase}
            </>
          )}
          {error && <Alert severity="warning">{error}</Alert>}
          {!phase && !error && (
            <>
              {queued && (
                <Alert severity="info">
                  {queued.doc.title || queued.doc.station} · {queued.doc.date} ·{" "}
                  {queued.doc.paid} ₴.{" "}
                  {rows.length
                    ? "Уточніть, який запис оновити."
                    : "Збігів немає. Спробуйте знайти запис за назвою чи датою."}
                </Alert>
              )}
              <TextField
                size="small"
                label={
                  payments.length
                    ? "Виберіть списання · назва, дата або сума"
                    : "Виберіть запис · пошук за назвою або датою"
                }
                value={filter}
                onChange={(e) => search(e.target.value)}
              />
              {payments.length
                ? visible.slice(0, 50).map((p) => (
                    <Button key={p.id} onClick={() => prepare(base!, docs, p)}>
                      {p.date} · {p.name} · {p.paid} ₴ · {p.bank}
                    </Button>
                  ))
                : (queued && filter.trim() ? pool : rows)
                    .filter((r) =>
                      (r.title + " " + r.date)
                        .toLowerCase()
                        .includes(filter.toLowerCase()),
                    )
                    .slice(0, queued ? 5 : 50)
                    .map((r) => (
                      <Button
                        key={r.id}
                        onClick={() => {
                          search("");
                          void start(r);
                        }}
                      >
                        {r.title} · {r.date} · {r.paid} ₴
                      </Button>
                    ))}
              {!queued && (
                <Typography variant="caption">
                  Показано до 50 збігів. Уточніть пошук, якщо потрібного рядка
                  немає.
                </Typography>
              )}
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={() => close(false)}>Скасувати</Button>
        {error && <Button onClick={() => void start(base)}>Повторити</Button>}
      </DialogActions>
    </Dialog>
  );
}
