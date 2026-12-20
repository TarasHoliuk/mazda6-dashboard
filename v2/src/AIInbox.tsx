import Photos from "./Photos";
import { useState, useEffect, useRef } from "react";
import {
  Alert,
  Button,
  Dialog,
  DialogTitle,
  DialogContent,
  Stack,
  MenuItem,
  TextField,
  Typography,
} from "@mui/material";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Expense, Vehicle } from "./types";
import { rank, type Hint } from "./match";
import EventEditor from "./EventEditor";

const sources = {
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
  result?: Expense & { hint?: Hint };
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
    if (scale === 1 && file.type === "image/jpeg" && file.size < 800000) {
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
    return c.toDataURL("image/jpeg", 0.93).split(",")[1];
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
  const [mode, select] = useState<Mode>("visit"),
    [files, choose] = useState<File[]>([]),
    [groups, group] = useState("");
  const [error, fail] = useState(""),
    [busy, lock] = useState(false),
    [seed, edit] = useState<Expense>();
  const [explanation, describe] = useState("");
  const [attach, only] = useState(false);
  const [matching, pick] = useState<Job>();
  const pending = useRef(new Set<string>());
  useEffect(() => {
    if (!open || busy || seed || matching) return;
    const job = state?.jobs?.find(
      (x) => x.state === "review" && x.result && pending.current.has(x.id),
    );
    if (job) {
      pending.current.delete(job.id);
      if (job.attach) pick(job);
      else edit({ ...job.result!, id: job.id });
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
      if (!document.hidden)
        rpc("list").catch(() => fail("Черга недоступна. Повторюємо запит…"));
    };
    refresh();
    const timer = setInterval(refresh, 12000);
    return () => {
      clearInterval(timer);
      seq.current++;
    };
  }, [open, busy, seed]);
  async function send() {
    const nums = groups.trim().split(/[ ,]+/).map(Number);
    if (
      nums.length !== files.length ||
      nums.some((x) => !Number.isInteger(x) || x < 1 || x > 8)
    )
      throw Error("Вкажіть номер події для кожного фото.");
    const batches = [];
    for (const n of new Set(nums)) {
      const list = files.filter((_, i) => nums[i] === n);
      if (list.length > (mode === "visit" ? 3 : 1))
        throw Error("До трьох фото на акт або один чек на заправку.");
      const photos = [];
      for (const f of list) photos.push(await encode(f));
      if (photos.join("").length > 2599900)
        throw Error("Зменште розмір фото цієї події.");
      batches.push({ j: crypto.randomUUID(), mode, photos });
    }
    choose([]);
    describe("");
    group("");
    for (const b of batches) {
      try {
        const data = await rpc("submit", {
          ...b,
          entry: {
            explanation,
            attach: attach || /прикріп|долучи|прив.яж/i.test(explanation),
          },
        });
        pending.current.add(b.j);
        if (!data.jobs?.some((job) => job.id === b.j)) throw Error();
      } catch {
        throw Error(
          "Можливе часткове завантаження. Перевірте чергу перед повтором.",
        );
      }
    }
  }
  return (
    <>
      <Button onClick={() => show(true)}>Розпізнати документ · β</Button>
      <Dialog
        open={open && !seed && !matching}
        onClose={() => !busy && show(false)}
        fullWidth
        maxWidth="sm"
      >
        <DialogTitle>Документи · {car.vehicle_name}</DialogTitle>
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
                <Typography>
                  {state.online
                    ? "Сервер на зв’язку"
                    : "Сервер офлайн · завдання в черзі"}
                </Typography>
                <Typography variant="body2">
                  Документи передаються через Supabase на прив’язаний телефон.
                  Фото зберігаються з чернеткою, після підтвердження залишаються
                  в записі. До цього витрата не впливає на статистику.
                </Typography>
                <TextField
                  select
                  disabled={busy}
                  label="Дія"
                  value={attach ? "attach" : "create"}
                  onChange={(e) => only(e.target.value === "attach")}
                >
                  <MenuItem value="create">Новий запис</MenuItem>
                  <MenuItem value="attach">
                    Прикріпити до наявного запису
                  </MenuItem>
                </TextField>
                <TextField
                  select
                  disabled={busy}
                  label="Джерело"
                  value={mode}
                  onChange={(e) => {
                    select(e.target.value as Mode);
                    choose([]);
                    group("");
                  }}
                >
                  {Object.entries(sources).map(([k, v]) => (
                    <MenuItem key={k} value={k}>
                      {v}
                    </MenuItem>
                  ))}
                </TextField>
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
                      group(
                        next
                          .map((_, i) => (mode === "visit" ? 1 : i + 1))
                          .join(" "),
                      );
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
                      helperText="Зберігається з чернетками пакета. Групування задайте номерами."
                    />
                    {files.map((f, i) => (
                      <Typography variant="body2" key={i}>
                        {i + 1}. {f.name}
                      </Typography>
                    ))}
                    {mode === "visit" && (
                      <TextField
                        label="Номери візитів у порядку фото"
                        helperText="Наприклад, 1 1 2 2 для двох актів по два фото"
                        value={groups}
                        onChange={(e) => group(e.target.value)}
                      />
                    )}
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
                      {i + 1}. {sources[job.mode]} · {labels[job.state]}
                    </Typography>
                    {(job.state === "review" || job.state === "failed") && (
                      <Button disabled={busy} onClick={() => pick(job)}>
                        Знайти запис і прикріпити фото
                      </Button>
                    )}
                    {!job.attach && job.result && job.state === "review" && (
                      <>
                        <Alert severity="info">
                          {job.result.note ||
                            "Звірте з оригіналом дату, суми та назви. Перевірте, чи подія вже є в журналі."}
                        </Alert>
                        <Button
                          disabled={busy}
                          onClick={() => edit({ ...job.result!, id: job.id })}
                        >
                          Переглянути й виправити
                        </Button>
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
                const rows = rank(
                  car.ledger.items,
                  matching.result ?? ({} as Expense),
                  matching.explanation || "",
                  matching.mode === "visit",
                );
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
                        row.visit?.service || row.station,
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
