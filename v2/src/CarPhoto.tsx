import {
  generatePreview,
  type Description,
  type PreviewStage,
} from "./coverRequest";
import { Car, Sparkles, Images } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  Alert,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Tooltip,
  Stack,
  Typography,
  TextField,
} from "@mui/material";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Vehicle } from "./types";
import "./photo.css";

type Props = {
  mini?: boolean;
  car: Vehicle;
  client: SupabaseClient | null;
  owner: string;
};
const bucket = "vehicle-photos";
const path = (owner: string, id: string) => `${owner}/${id}/cover.webp`;
const demoPhotos = new Map<string, Blob>();

export async function removeCover(
  client: SupabaseClient,
  owner: string,
  id: string,
) {
  const { error } = await client.storage.from(bucket).remove([path(owner, id)]);
  if (error) throw new Error("Не вдалося видалити фото. Спробуйте ще раз.");
}

// Only pixels from the decoded frame are written to storage, never the source file.
async function prepare(file: File): Promise<Blob> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type))
    throw new Error("Виберіть фото у форматі JPEG, PNG або WebP.");
  const image = await createImageBitmap(file).catch(() => {
    throw new Error("Не вдалося відкрити фото. Виберіть інший файл.");
  });
  const canvas = document.createElement("canvas");
  try {
    const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Браузер не зміг обробити фото.");
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  } finally {
    image.close();
  }
  for (const quality of [0.88, 0.74, 0.55]) {
    let blob = await new Promise<Blob | null>((done) =>
      canvas.toBlob(done, "image/webp", quality),
    );
    // Safari can silently return PNG when WebP encoding is unavailable.
    if (blob?.type !== "image/webp") {
      const { default: encode } = await import("@jsquash/webp/encode.js");
      const pixels = canvas
        .getContext("2d")!
        .getImageData(0, 0, canvas.width, canvas.height);
      const bytes = await encode(pixels, {
        quality: Math.round(quality * 100),
      });
      blob = new Blob([bytes], { type: "image/webp" });
    }
    if (blob.size <= 2 * 1024 * 1024) return blob;
  }
  throw new Error("Не вдалося зменшити фото до 2 МіБ. Виберіть інше.");
}

function Photo({ blob, name }: { blob: Blob; name: string }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [blob]);
  return url ? <img src={url} alt={name} /> : null;
}

export default function CarPhoto(props: Props) {
  return <Cover key={path(props.owner, props.car.vehicle_id)} {...props} />;
}

function Cover({ mini, client, owner, car }: Props) {
  const location = path(owner, car.vehicle_id);
  const input = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<Blob | null>(null);
  const [draft, setDraft] = useState<Blob | null>(null);
  const [removing, setRemoving] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [mode, modeTo] = useState<"pick" | "generate" | null>(null);
  const [fields, update] = useState<Description>({
    make: "",
    model: "",
    year: "",
    body: "",
    color: "",
  });
  const [running, run] = useState(false);
  const [stage, stageTo] = useState<PreviewStage>("connecting");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const open = !!draft || removing || !!mode;
  function choose() {
    setError("");
    update({
      make: car.make || "",
      model: car.model || "",
      year: car.year?.toString() || "",
      color: "",
      body: "",
    });
    modeTo("pick");
  }
  async function generate() {
    if (!client || busy || pending.current) return;
    const task = new AbortController();
    pending.current = task;
    stageTo("connecting");
    run(true);
    setError("");
    try {
      const file = await generatePreview(client, fields, task.signal, stageTo);
      const blob = await prepare(file);
      if (!task.signal.aborted) setDraft(blob);
    } catch (e) {
      if (!task.signal.aborted)
        setError(
          e instanceof Error && /[а-яіїє]/i.test(e.message)
            ? e.message
            : "Не вдалося відкрити зображення.",
        );
    } finally {
      if (pending.current === task) {
        pending.current = null;
        run(false);
      }
    }
  }

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    async function load() {
      if (!client) return demoPhotos.get(location) ?? null;
      const { data, error } = await client.storage
        .from(bucket)
        .download(location, {}, { cache: "no-store" });
      if (!error) return data;
      if (
        ("statusCode" in error && String(error.statusCode) === "404") ||
        ("status" in error && error.status === 404) ||
        /object not found/i.test(error.message)
      )
        return null;
      // Binary downloads leave the Storage error body on the original Response.
      if ("originalError" in error && error.originalError instanceof Response) {
        const response = error.originalError;
        if (response.status === 404) return null;
        if (response.status === 400) {
          const detail = await response.json().catch(() => null);
          if (
            String(detail?.statusCode) === "404" ||
            detail?.code === "NoSuchKey"
          )
            return null;
        }
      }
      throw error;
    }
    const changed = () => setAttempt((i) => i + 1);
    if (mini) window.addEventListener(location, changed);
    load()
      .then((blob) => {
        if (active) setPhoto(blob);
      })
      .catch(() => {
        if (active) setError("Не вдалося завантажити фото.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      window.removeEventListener(location, changed);
      active = false;
    };
  }, [client, location, attempt]);

  async function pick(file: File) {
    setBusy(true);
    setError("");
    try {
      setDraft(await prepare(file));
    } catch (e) {
      setError(
        e instanceof Error && /[а-яіїє]/i.test(e.message)
          ? e.message
          : "Не вдалося обробити фото.",
      );
    } finally {
      setBusy(false);
    }
  }
  function close() {
    pending.current?.abort();
    pending.current = null;
    run(false);
    modeTo(null);
    setDraft(null);
    setRemoving(false);
    setError("");
  }
  async function save() {
    if (busy || (!draft && !removing)) return;
    setBusy(true);
    setError("");
    try {
      if (draft) {
        if (client) {
          const { error } = await client.storage
            .from(bucket)
            .upload(location, draft, {
              upsert: true,
              contentType: "image/webp",
              cacheControl: "0",
            });
          if (error) throw error;
        } else demoPhotos.set(location, draft);
      } else if (client) await removeCover(client, owner, car.vehicle_id);
      else demoPhotos.delete(location);
      setPhoto(draft);
      window.dispatchEvent(new Event(location));
      close();
    } catch {
      setError(
        removing
          ? "Не вдалося видалити фото. Спробуйте ще раз."
          : "Не вдалося зберегти фото. Спробуйте ще раз.",
      );
    } finally {
      setBusy(false);
    }
  }
  if (mini) return photo ? <Photo name="" blob={photo} /> : <Car />;
  const camera = (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 7h3l2-3h6l2 3h3a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z" />
      <circle cx="12" cy="13" r="4" />
    </svg>
  );
  return (
    <div className="car-cover">
      <input
        hidden
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        aria-label="Вибрати фото авто"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void pick(file);
        }}
      />
      {loading || (busy && !open) ? (
        <div className="cover-empty">
          <CircularProgress size={22} aria-label="Обробка фото" />
        </div>
      ) : photo ? (
        <div className="cover-image">
          <Photo blob={photo} name={car.vehicle_name} />
          <div className="cover-actions">
            <Tooltip title="Замінити фото">
              <IconButton aria-label="Замінити фото" onClick={choose}>
                {camera}
              </IconButton>
            </Tooltip>
            <Tooltip title="Видалити фото">
              <IconButton
                aria-label="Видалити фото"
                onClick={() => {
                  setError("");
                  setRemoving(true);
                }}
              >
                <svg
                  width="21"
                  height="21"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7" />
                </svg>
              </IconButton>
            </Tooltip>
          </div>
        </div>
      ) : (
        <Tooltip title="Завантажити фото або згенерувати зображення">
          <Button
            className="cover-empty"
            aria-label="Додати фото"
            startIcon={camera}
            onClick={choose}
          >
            Додати фото
          </Button>
        </Tooltip>
      )}
      {error && !open && (
        <Alert
          severity="error"
          action={
            <Button onClick={() => setAttempt((n) => n + 1)}>Повторити</Button>
          }
        >
          {error}
        </Alert>
      )}
      <Dialog
        open={open}
        fullWidth
        maxWidth="sm"
        onClose={busy ? undefined : close}
        aria-labelledby={`cover-${car.vehicle_id}`}
      >
        <DialogTitle id={`cover-${car.vehicle_id}`}>
          {removing
            ? "Видалити фото?"
            : draft
              ? "Перегляд фото"
              : mode === "generate"
                ? "Студійне зображення"
                : "Фото автомобіля"}
        </DialogTitle>
        <DialogContent>
          {draft ? (
            <div className="cover-preview">
              <Photo blob={draft} name={car.vehicle_name} />
            </div>
          ) : mode === "pick" ? (
            <Stack spacing={1.5} sx={{ pt: 0.5 }}>
              <Button
                size="large"
                variant="outlined"
                startIcon={<Images />}
                disabled={busy}
                onClick={() => input.current?.click()}
              >
                Завантажити своє фото
              </Button>
              <Typography variant="caption">JPEG, PNG або WebP</Typography>
              <Button
                size="large"
                variant="contained"
                startIcon={<Sparkles />}
                disabled={!client || busy}
                onClick={() => {
                  setError("");
                  modeTo("generate");
                }}
              >
                Згенерувати з AI
              </Button>
              <Typography variant="body2" color="text.secondary">
                {client
                  ? "Автомобіль на білому фоні, вигляд спереду й збоку. Ви побачите результат перед збереженням."
                  : "Для генерації увійдіть у застосунок."}
              </Typography>
            </Stack>
          ) : mode === "generate" ? (
            <Stack spacing={2} sx={{ pt: 1 }}>
              {(
                [
                  ["make", "Марка", "Mazda"],
                  ["model", "Модель", "6"],
                  ["year", "Рік випуску", "2019"],
                  ["body", "Кузов", "Седан, універсал, кросовер"],
                  ["color", "Колір", "Червоний металік"],
                ] as const
              ).map(([key, label, placeholder]) => (
                <TextField
                  key={key}
                  size="small"
                  label={label}
                  autoFocus={key === "color"}
                  placeholder={placeholder}
                  required={key !== "body"}
                  disabled={running}
                  value={fields[key]}
                  inputProps={{
                    maxLength: key === "year" ? 4 : 48,
                    inputMode: key === "year" ? "numeric" : "text",
                  }}
                  onChange={(e) => update({ ...fields, [key]: e.target.value })}
                />
              ))}
              <Typography variant="body2" color="text.secondary">
                Для генерації передаємо AI лише ці поля. Паспорт авто залишиться
                без змін.
              </Typography>
              {running && (
                <Stack
                  direction="row"
                  gap={1}
                  alignItems="center"
                  role="status"
                >
                  <CircularProgress size={18} />
                  <span aria-live="polite">
                    {
                      {
                        connecting: "Підключаюся до каналу прев’ю…",
                        waking: "Буджу AI-сервер. Чекаю на відповідь Samsung…",
                        queued:
                          "Запит у черзі. Чекаю на підтвердження від Samsung…",
                        generating:
                          "Samsung прийняв запит. Створюю зображення…",
                        receiving: "Отримую зображення…",
                      }[stage]
                    }{" "}
                    Залиште вкладку відкритою до появи прев’ю.
                  </span>
                </Stack>
              )}
            </Stack>
          ) : (
            <p>
              Фото автомобіля «{car.vehicle_name}» буде видалено без можливості
              відновлення.
            </p>
          )}
          {error && <Alert severity="error">{error}</Alert>}
        </DialogContent>
        <DialogActions sx={{ p: 2, flexWrap: "wrap", gap: 0.5 }}>
          <Button disabled={busy} color="inherit" onClick={close}>
            Скасувати
          </Button>
          {mode === "generate" && draft && (
            <Button
              disabled={busy}
              onClick={() => {
                setDraft(null);
                setError("");
              }}
            >
              Змінити опис
            </Button>
          )}
          {mode === "generate" && !draft && (
            <Button
              variant="contained"
              startIcon={<Sparkles />}
              disabled={running || busy}
              onClick={generate}
            >
              Згенерувати
            </Button>
          )}
          {(removing || draft) && (
            <Button
              disabled={busy}
              color={removing ? "error" : "primary"}
              variant="contained"
              onClick={save}
            >
              {removing ? "Видалити" : "Зберегти фото"}
            </Button>
          )}
        </DialogActions>
      </Dialog>
    </div>
  );
}
