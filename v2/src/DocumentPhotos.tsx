import { useEffect, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Stack,
  Tooltip,
  Typography,
} from "@mui/material";
import type { Journal, PhotoSet } from "./journal";
import { encode } from "./documentImage";

export function ScanIcon({ size = 22 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      stroke="currentColor"
      fill="none"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 8V5a2 2 0 0 1 2-2h3m8 0h3a2 2 0 0 1 2 2v3m0 8v3a2 2 0 0 1-2 2h-3m-8 0H5a2 2 0 0 1-2-2v-3M7 8h10M5 12h14M7 16h6" />
    </svg>
  );
}

function Tile({
  photo,
  label,
  onRemove,
  disabled,
}: {
  photo: File | string;
  label: string;
  onRemove?: () => void;
  disabled?: boolean;
}) {
  const [url, setUrl] = useState("");
  const [open, show] = useState(false);
  const [zoom, enlarge] = useState(false);
  useEffect(() => {
    if (typeof photo === "string") {
      setUrl("data:image/jpeg;base64," + photo);
      return;
    }
    const src = URL.createObjectURL(photo);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [photo]);
  return (
    <Box sx={{ position: "relative", minWidth: 0 }}>
      <Box
        component="button"
        type="button"
        aria-label={"Переглянути " + label}
        onClick={() => {
          show(true);
          enlarge(false);
        }}
        sx={{
          width: "100%",
          display: "block",
          overflow: "hidden",
          background: "var(--canvas)",
          border: "1px solid var(--edge)",
          p: 0,
          borderRadius: 2,
          cursor: "zoom-in",
          "&:hover": { borderColor: "primary.main" },
        }}
      >
        {url && (
          <img
            alt=""
            src={url}
            style={{
              display: "block",
              height: 112,
              width: "100%",
              objectFit: "contain",
            }}
          />
        )}
        <Typography
          component="span"
          variant="caption"
          noWrap
          title={label}
          sx={{
            display: "block",
            p: 0.65,
            color: "var(--ink)",
            bgcolor: "white",
          }}
        >
          {label}
        </Typography>
      </Box>
      {onRemove && (
        <Tooltip title="Прибрати">
          <span style={{ position: "absolute", right: 4, top: 4 }}>
            <IconButton
              type="button"
              size="small"
              disabled={disabled}
              aria-label={"Прибрати " + label}
              onClick={onRemove}
              sx={{
                width: 32,
                height: 32,
                bgcolor: "white",
                border: "1px solid var(--edge)",
                color: "var(--ink)",
                "&:hover": { bgcolor: "#fff1f1", color: "error.main" },
              }}
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </IconButton>
          </span>
        </Tooltip>
      )}
      {open && (
        <Dialog
          open
          onClose={() => show(false)}
          maxWidth="lg"
          fullWidth
          aria-label={label}
        >
          <DialogContent
            sx={{ p: 1, bgcolor: "var(--canvas)", overflow: "auto" }}
          >
            <img
              src={url}
              alt={label}
              onClick={() => enlarge(!zoom)}
              style={{
                display: "block",
                margin: "auto",
                width: zoom ? "auto" : "100%",
                maxHeight: zoom ? "none" : "73vh",
                maxWidth: "none",
                objectFit: "contain",
                cursor: zoom ? "zoom-out" : "zoom-in",
              }}
            />
          </DialogContent>
          <DialogActions>
            <Button onClick={() => enlarge(!zoom)}>
              {zoom ? "Вмістити" : "Збільшити"}
            </Button>
            <Button onClick={() => show(false)}>Закрити</Button>
          </DialogActions>
        </Dialog>
      )}
    </Box>
  );
}

const grid = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill,minmax(min(112px,100%),1fr))",
  gap: 1,
};
export function Thumbnails({ images }: { images: string[] }) {
  return (
    <Box sx={grid}>
      {images.map((photo, i) => (
        <Tile key={i} photo={photo} label={"Фото " + (i + 1)} />
      ))}
    </Box>
  );
}

export function PhotoPicker({
  files,
  change,
  disabled,
  limit = 8,
}: {
  files: File[];
  change: (files: File[]) => void;
  disabled: boolean;
  limit?: number;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const [error, fail] = useState("");
  function add(next: FileList | null) {
    if (disabled || !next?.length) return;
    const incoming = Array.from(next);
    if (
      incoming.some(
        (f) =>
          !["image/jpeg", "image/png", "image/webp"].includes(f.type) ||
          f.size > 12000000 ||
          !f.size,
      )
    ) {
      fail("Виберіть JPG, PNG або WebP до 12 МБ кожне.");
      return;
    }
    const all = [...files, ...incoming];
    const unique = all.filter(
      (file, i) =>
        all.findIndex(
          (f) =>
            f.name === file.name &&
            f.size === file.size &&
            f.lastModified === file.lastModified,
        ) === i,
    );
    if (unique.length > limit) {
      fail("Забагато фото. Приберіть зайві файли або виберіть менше.");
      return;
    }
    change(unique);
    fail("");
  }
  return (
    <Stack spacing={1.5}>
      <input
        hidden
        ref={picker}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple
        disabled={disabled}
        onChange={(e) => {
          add(e.target.files);
          e.target.value = "";
        }}
      />
      <Box
        component="button"
        type="button"
        disabled={disabled || limit <= files.length}
        onClick={() => picker.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          add(e.dataTransfer.files);
        }}
        sx={{
          textAlign: "center",
          border: "1.5px dashed",
          borderColor: drag ? "var(--accent)" : "var(--edge)",
          borderRadius: "var(--shape)",
          bgcolor: drag ? "var(--tint)" : "var(--canvas)",
          cursor: "pointer",
          p: 2,
          color: "var(--ink)",
          "&:hover": { borderColor: "var(--accent)" },
          "&:disabled": { opacity: 0.65, cursor: "default" },
          "& > *": { pointerEvents: "none" },
        }}
      >
        <Box
          component="span"
          sx={{
            display: "inline-flex",
            alignItems: "center",
            gap: 1,
            border: "1px solid",
            borderColor: "primary.light",
            color: "primary.main",
            bgcolor: "white",
            borderRadius: 2,
            px: 2,
            py: 1,
            font: "inherit",
            fontWeight: 650,
            fontSize: 14,
          }}
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5" />
          </svg>
          {files.length >= limit
            ? "Ліміт фото вичерпано"
            : files.length
              ? "Додати ще"
              : "Вибрати фото"}
        </Box>
        <Typography
          variant="body2"
          component="span"
          display="block"
          sx={{ mt: 1 }}
        >
          або перетягніть сюди JPG, PNG чи WebP
        </Typography>
        <Typography variant="caption" color="text.secondary" component="span">
          До 8 фото · по 12 МБ кожне
        </Typography>
      </Box>
      {error && (
        <Alert severity="warning" onClose={() => fail("")}>
          {error}
        </Alert>
      )}
      {!!files.length && (
        <Box sx={grid}>
          {files.map((f, i) => (
            <Tile
              key={JSON.stringify([f.name, f.size, f.lastModified])}
              photo={f}
              label={i + 1 + ". " + f.name}
              disabled={disabled}
              onRemove={() => {
                change(files.filter((x) => x !== f));
                fail("");
              }}
            />
          ))}
        </Box>
      )}
    </Stack>
  );
}

type ManagerProps = {
  journal: Journal;
  car: string;
  item: string;
  count?: number;
  refresh: () => void;
};
export function DocumentManager(props: ManagerProps) {
  const [open, show] = useState(false);
  const [count, setCount] = useState(props.count);
  return (
    <>
      <Button
        type="button"
        variant="outlined"
        fullWidth
        sx={{ mb: 1.5 }}
        startIcon={<ScanIcon />}
        onClick={() => show(true)}
      >
        Документи {count ? "· " + count : "· Додати фото"}
      </Button>
      {open && (
        <ManageDialog
          {...props}
          close={() => show(false)}
          saved={(n) => {
            setCount(n);
            show(false);
            props.refresh();
          }}
        />
      )}
    </>
  );
}

function ManageDialog({
  journal,
  car,
  item,
  saved,
  close,
}: ManagerProps & { saved: (n: number) => void; close: () => void }) {
  const [data, set] = useState<PhotoSet>(),
    [error, fail] = useState(""),
    [busy, lock] = useState(false);
  const [files, change] = useState<File[]>([]),
    [removed, mark] = useState<number[]>([]);
  useEffect(() => {
    let live = true;
    journal
      .readPhotos(car, item)
      .then((d) => {
        if (live) set(d);
      })
      .catch(() => {
        if (live)
          fail("Не вдалося завантажити документи. Відкрийте вікно ще раз.");
      });
    return () => {
      live = false;
    };
  }, [journal, car, item]);
  const excess =
    files.length +
    (data?.images.length ?? 0) -
    removed.length -
    Math.max(8, data?.images.length ?? 0);
  async function save() {
    if (!data || busy || excess > 0) return;
    lock(true);
    fail("");
    try {
      const additions = [];
      for (const file of files) additions.push(await encode(file));
      const keep = data.images
        .map((_, i) => i)
        .filter((i) => !removed.includes(i));
      const count = await journal.savePhotos(
        car,
        item,
        data.revision,
        keep,
        additions,
      );
      saved(count);
    } catch (e) {
      fail(
        e instanceof Error && /[а-яіїє]/i.test(e.message)
          ? e.message
          : "Не вдалося зберегти фото. Перевірте з’єднання та формат файлів.",
      );
      lock(false);
    }
  }
  return (
    <Dialog
      open
      fullWidth
      maxWidth="sm"
      aria-label="Документи запису"
      onClose={(_, reason) => {
        if (!busy && reason !== "backdropClick") close();
      }}
    >
      <DialogTitle>Документи запису</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <Typography variant="body2" color="text.secondary">
            Фото зберігаються окремо від змін у записі. Натисніть мініатюру для
            перегляду.
          </Typography>
          {!data && !error && <Typography>Завантаження…</Typography>}
          {data && (
            <>
              {data.images.length > removed.length && (
                <Box sx={grid}>
                  {data.images.map((photo, i) =>
                    removed.includes(i) ? null : (
                      <Tile
                        key={i}
                        photo={photo}
                        label={"Фото " + (i + 1)}
                        disabled={busy}
                        onRemove={() => mark([...removed, i])}
                      />
                    ),
                  )}
                </Box>
              )}
              {!!removed.length && (
                <Alert
                  severity="warning"
                  action={
                    <Button
                      disabled={busy}
                      color="inherit"
                      onClick={() => mark([])}
                    >
                      Повернути
                    </Button>
                  }
                >
                  Буде видалено фото: {removed.map((i) => i + 1).join(", ")}.
                  Після збереження відновити їх не вдасться.
                </Alert>
              )}
              <PhotoPicker
                files={files}
                change={change}
                disabled={busy}
                limit={
                  Math.max(8, data.images.length) -
                  data.images.length +
                  removed.length
                }
              />
            </>
          )}
          {excess > 0 && (
            <Alert severity="warning">
              Перевищено ліміт фото. Приберіть зайві зображення ({excess}).
            </Alert>
          )}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button disabled={busy} onClick={close}>
          Скасувати
        </Button>
        <Button
          variant="contained"
          color={removed.length ? "error" : "primary"}
          disabled={
            !data || busy || excess > 0 || (!removed.length && !files.length)
          }
          onClick={save}
        >
          {busy
            ? "Збереження…"
            : removed.length
              ? "Зберегти й видалити (" + removed.length + ")"
              : "Зберегти фото"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
