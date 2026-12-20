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
// Preserve small JPEG scans without copying APP metadata or thumbnails.
// Fall back to canvas for EXIF orientation and other formats.
function scanBytes(bytes: Uint8Array) {
  if (bytes[0] !== 255 || bytes[1] !== 216) return;
  const parts = [bytes.slice(0, 2)];
  let supported = false;
  segments: for (let i = 2; i + 4 < bytes.length; ) {
    if (bytes[i] !== 255) return;
    const tag = bytes[i + 1],
      size = bytes[i + 2] * 256 + bytes[i + 3];
    if (size < 2 || i + 2 + size > bytes.length) return;
    if (tag === 192 || tag === 194) supported = true;
    if (tag === 225) return;
    if (tag === 218 && supported) {
      for (let j = i + size + 2; j < bytes.length - 1; j++) {
        if (bytes[j] !== 255) continue;
        const k = bytes[j + 1];
        if (k === 0 || (k >= 208 && k <= 215)) continue;
        if (k !== 217) {
          parts.push(bytes.slice(i, j));
          i = j;
          continue segments;
        }
        parts.push(bytes.slice(i, j + 2));
        return btoa(
          parts
            .map((part) => {
              let s = "";
              for (let p = 0; p < part.length; p += 8192)
                s += String.fromCharCode(...part.subarray(p, p + 8192));
              return s;
            })
            .join(""),
        );
      }
      return;
    }
    if (tag < 224) parts.push(bytes.slice(i, i + size + 2));
    i += size + 2;
  }
}
async function encode(file: File) {
  if (!/image\/(png|jpeg|webp)$/.test(file.type) || file.size > 12000000)
    throw Error();
  const image = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
    if (scale === 1 && file.type === "image/jpeg" && file.size < 630000) {
      const scan = scanBytes(new Uint8Array(await file.arrayBuffer()));
      if (scan) return scan;
    }
    const c = document.createElement("canvas");
    c.width = Math.round(image.width * scale);
    c.height = Math.round(image.height * scale);
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(image, 0, 0, c.width, c.height);
    for (const quality of [0.93, 0.84, 0.74, 0.62]) {
      const encoded = c.toDataURL("image/jpeg", quality).split(",")[1];
      if (encoded.length < 850000) return encoded;
    }
    throw Error("Зменште розмір фото.");
  } finally {
    image.close();
  }
}

export default function AIInbox({
  client,
  car,
  reload,
}: {
  client: SupabaseClient;
  car: Vehicle;
  reload: () => Promise<unknown>;
}) {
  const [open, show] = useState(false),
    [state, set] = useState<Status>(),
    [pair, code] = useState("");
  const [files, choose] = useState<File[]>([]);
  const [error, fail] = useState(""),
    [busy, lock] = useState(false),
    [seed, edit] = useState<Expense>();
  const [explanation, describe] = useState("");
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
          /останн|перш|наявн|існуюч|прикріп/i.test(
            job.result?.scope ?? job.explanation ?? "",
          )) ||
        (rows[0].score >= 7 && rows[0].reasons.length >= 2))
    );
  }
  function review(job: Job) {
    if (suggestAttach(job)) pick(job);
    else if (job.result) edit({ ...job.result, id: job.id });
  }
  const [matching, pick] = useState<Job>();
  const pending = useRef(new Set<string>());
  useEffect(() => {
    if (!open || busy || seed || matching) return;
    const job = state?.jobs?.find(
      (x) => x.state === "review" && x.result && pending.current.has(x.id),
    );
    if (job) {
      pending.current.delete(job.id);
      review(job);
    }
  }, [state, open, busy, seed, matching]);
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
      fail("");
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
    if (!open || busy || seed) return;
    const refresh = () => {
      if (!document.hidden && !matching)
        rpc("list").catch(() => fail("Черга недоступна. Повторюємо запит…"));
    };
    refresh();
    const timer = setInterval(refresh, 12000);
    return () => {
      clearInterval(timer);
      seq.current++;
    };
  }, [open, busy, seed, matching]);
  async function send() {
    const photos = [];
    for (const f of files) photos.push(await encode(f));
    const j = crypto.randomUUID();
    const data = await rpc("submit", {
      j,
      mode: "auto",
      photos,
      entry: { explanation },
    });
    if (!data.jobs?.some((job) => job.id === j))
      throw Error("Перевірте чергу.");
    pending.current.add(j);
    choose([]);
    describe("");
  }
  const status = state?.online
    ? "AI-сервер на зв’язку"
    : "AI-сервер тимчасово недоступний. Запит буде опрацьовано, коли сервер знову буде на зв’язку.";
  return (
    <>
      <Button onClick={() => show(true)}>Розпізнати документ · β</Button>
      <Dialog
        open={open && !seed && !matching}
        onClose={() => !busy && show(false)}
        fullWidth
        maxWidth="sm"
      >
        <DialogTitle>
          Документи · {car.vehicle_name}{" "}
          {state?.paired && (
            <Tooltip title={status} arrow>
              <span
                role="status"
                aria-label={status}
                tabIndex={0}
                style={{
                  display: "inline-block",
                  marginLeft: 6,
                  width: 11,
                  height: 11,
                  borderRadius: "50%",
                  background: state.online ? "#169749" : "#d23939",
                  cursor: "help",
                }}
              />
            </Tooltip>
          )}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            {error && <Alert severity="warning">{error}</Alert>}
            {state && !state.paired && (
              <>
                <TextField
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
              </>
            )}
            {state?.paired && (
              <>
                <Button component="label" variant="outlined" disabled={busy}>
                  Вибрати фото (до 8)
                  <input
                    hidden
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    multiple
                    onChange={(e) => {
                      const next = Array.from(e.target.files ?? []);
                      e.target.value = "";
                      if (next.length > 8) {
                        fail("Виберіть до 8 фото.");
                        return;
                      }
                      choose(next);
                      fail("");
                    }}
                  />
                </Button>
                {!!files.length && (
                  <>
                    <TextField
                      multiline
                      label="Пояснення для звірки"
                      value={explanation}
                      onChange={(e) => describe(e.target.value.slice(0, 1500))}
                      minRows={2}
                      placeholder="Наприклад, перші два фото з останнього візиту BRS, решта — чеки заправок"
                    />
                    {files.map((f, i) => (
                      <Typography variant="body2" key={i}>
                        {i + 1}. {f.name}
                      </Typography>
                    ))}
                    <Button
                      disabled={busy}
                      variant="contained"
                      onClick={() => act(send)}
                    >
                      Надіслати на розпізнавання
                    </Button>
                  </>
                )}
                {state.jobs?.map((job, i) => (
                  <Stack key={job.id} spacing={1}>
                    <Typography>
                      {i + 1}.{" "}
                      {job.result?.document === "notes"
                        ? "Рекомендації СТО"
                        : job.result?.document === "unknown"
                          ? "Тип не визначено"
                          : sources[job.mode]}{" "}
                      · {labels[job.state]}
                    </Typography>
                    {job.result?.pages && (
                      <Typography variant="body2">
                        Фото {job.result.pages.join(", ")}
                      </Typography>
                    )}
                    {(job.state === "review" || job.state === "failed") && (
                      <>
                        <Button
                          variant="contained"
                          disabled={busy}
                          onClick={() => review(job)}
                        >
                          {suggestAttach(job)
                            ? "Звірити наявний запис"
                            : "Переглянути чернетку"}
                        </Button>
                        {!job.attach &&
                          job.result &&
                          job.state === "review" &&
                          (suggestAttach(job) ? (
                            <Button
                              disabled={busy}
                              onClick={() =>
                                edit({ ...job.result!, id: job.id })
                              }
                            >
                              Створити окремий запис
                            </Button>
                          ) : (
                            <Button disabled={busy} onClick={() => pick(job)}>
                              Знайти наявний запис
                            </Button>
                          ))}
                      </>
                    )}
                    <Button
                      disabled={busy}
                      onClick={() =>
                        act(async () => {
                          if (
                            window.confirm(
                              "Відхилити чернетку й видалити її фото?",
                            )
                          )
                            await rpc("cancel", { j: job.id });
                        })
                      }
                    >
                      Відхилити
                    </Button>
                  </Stack>
                ))}
              </>
            )}
            <Button disabled={busy} onClick={() => show(false)}>
              Закрити
            </Button>
          </Stack>
        </DialogContent>
      </Dialog>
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
          keep={async (entry) => {
            await rpc("draft", { entry, j: seed.id });
          }}
          attachments={
            <Stack spacing={1} sx={{ mb: 2 }}>
              <Alert severity="info">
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
          }
          onClose={() => edit(undefined)}
          onSave={async (entry) => {
            await rpc("apply", { entry, j: seed.id });
            await reload();
          }}
        />
      )}
    </>
  );
}
