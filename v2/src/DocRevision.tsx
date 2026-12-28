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
import { mergeDebits, type Debit } from "./bank";
import EventEditor from "./EventEditor";
import { wake } from "./wake";
export type Revision = {
  text: string;
  files?: File[];
  target?: Expense;
  payment?: Debit;
  images?: string[];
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
  const [proof, setProof] = useState<PhotoSet>();
  function prepare(row: Expense, documents: Expense[], pay?: Debit) {
    setReview(propose(row, documents, text, pay));
    status("");
  }
  async function start(target?: Expense) {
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
  const committed = useRef(false);
  if (review && base)
    return (
      <EventEditor
        initial={base}
        car={car}
        draft={review.draft}
        revisionPreview
        attachments={
          <Stack spacing={1} sx={{ mb: 2 }}>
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
                Нові фото використано для звірки. Вкладення запису залишаться
                без змін.
              </Typography>
            )}
          </Stack>
        }
        onClose={() => close(committed.current)}
        onSave={async (e) => {
          if (
            e.id !== base.id ||
            e.version !== base.version ||
            committed.current
          )
            throw Error("Повторіть звірку.");
          if (
            proof &&
            proof.images === images &&
            (await journal.readPhotos(vehicle, base.id)).revision !==
              proof.revision
          )
            throw Error("Документи змінилися. Повторіть звірку.");
          await save({ ...e, vehicleId: vehicle });
          committed.current = true;
        }}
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
                : rows
                    .filter((r) =>
                      (r.title + " " + r.date)
                        .toLowerCase()
                        .includes(filter.toLowerCase()),
                    )
                    .slice(0, 50)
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
              <Typography variant="caption">
                Показано до 50 збігів. Уточніть пошук, якщо потрібного рядка
                немає.
              </Typography>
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
