import { useEffect, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  LinearProgress,
  MenuItem,
  Stack,
  TextField,
  Typography,
  useMediaQuery,
} from "@mui/material";
import { fingerprint, parseRecords, template } from "./importRecords";
import { eventKinds } from "./eventDraft";
import { odometerWarning } from "./odometer";
import { PAGE, type Journal } from "./journal";
import type { Expense, Vehicle } from "./types";

type Props = {
  cars: Vehicle[];
  selected: string;
  locked: boolean;
  journal: Journal | null;
  save: (car: Vehicle, rows: Expense[]) => Promise<void>;
  close: () => void;
};

type Preview = {
  entries: { row: Expense; file: string; warning: string }[];
  errors: string[];
  skipped: number;
};

function download(format: "csv" | "json") {
  const url = URL.createObjectURL(
    new Blob([template(format)], {
      type: format === "csv" ? "text/csv;charset=utf-8" : "application/json",
    }),
  );
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "journal-template." + format;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

async function inspect(
  files: File[],
  car: Vehicle,
  journal: Journal | null,
  signal: AbortSignal,
): Promise<Preview> {
  const preview: Preview = { entries: [], errors: [], skipped: 0 };
  const { errors, entries } = preview;
  if (files.reduce((sum, f) => sum + f.size, 0) > 4 * 1024 * 1024) {
    errors.push("Загальний розмір файлів перевищує 4 МіБ.");
    return preview;
  }
  const parsed: { row: Expense; file: string }[] = [];
  for (const file of files) {
    signal.throwIfAborted();
    const ext = file.name.toLowerCase().split(".").pop();
    if (ext !== "csv" && ext !== "json") {
      errors.push(file.name + " — виберіть CSV або JSON.");
      continue;
    }
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(
        await file.arrayBuffer(),
      );
      const result = parseRecords(text, ext);
      for (const issue of result.errors) errors.push(file.name + " — " + issue);
      if (!result.rows.length && !result.errors.length)
        errors.push(file.name + " — немає записів.");
      if (parsed.length + result.rows.length > 500) {
        errors.push(
          "Вибрано понад 500 записів. Розділіть їх на кілька імпортів.",
        );
        return preview;
      }
      for (const row of result.rows) parsed.push({ row, file: file.name });
    } catch {
      errors.push(
        file.name +
          " — не вдалося прочитати файл. Перевірте формат і кодування UTF-8.",
      );
    }
  }
  if (!parsed.length) return preview;
  const existing = car.ledger.items;
  const seen = new Set<string>();
  for (let i = 0; i < existing.length; i += PAGE) {
    signal.throwIfAborted();
    const batch = existing.slice(i, i + PAGE);
    const records = journal ? await journal.page(car.vehicle_id, batch) : batch;
    for (const record of records) seen.add(fingerprint(record));
  }
  for (const entry of parsed) {
    const key = fingerprint(entry.row);
    if (seen.has(key)) {
      preview.skipped++;
      continue;
    }
    seen.add(key);
    entries.push({ ...entry, warning: "" });
  }
  const readings = [...existing, ...entries.map((e) => e.row)].filter(
    (r) => r.odometer_km != null,
  );
  for (const entry of entries)
    entry.warning = odometerWarning(entry.row, readings);
  return preview;
}

const dateFormat = new Intl.DateTimeFormat("uk-UA", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const monthFormat = new Intl.DateTimeFormat("uk-UA", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

function displayDate(value: string) {
  const month = value.length === 7;
  const date = new Date(value + (month ? "-01" : "") + "T00:00:00Z");
  return Number.isFinite(date.valueOf())
    ? (month ? monthFormat : dateFormat).format(date)
    : "Без дати";
}

const money = new Intl.NumberFormat("uk-UA", {
  style: "currency",
  currency: "UAH",
});

export default function ImportDialog({
  cars,
  selected,
  locked,
  journal,
  save,
  close,
}: Props) {
  const mobile = useMediaQuery("(max-width:600px)");
  const picker = useRef<HTMLInputElement>(null);
  const [vehicle, setVehicle] = useState(selected || cars[0]?.vehicle_id || "");
  const car =
    !locked && cars.length === 1
      ? cars[0]
      : cars.find((c) => c.vehicle_id === (locked ? selected : vehicle));
  const [files, setFiles] = useState<File[]>([]);
  const [drag, setDrag] = useState(false);
  const [result, setResult] = useState<{
    files: File[];
    car: Vehicle;
    preview: Preview;
  } | null>(null);
  const [confirmation, setConfirmation] = useState<Preview | null>(null);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState("");
  const preview =
    result && result.files === files && result.car === car
      ? result.preview
      : null;
  const ready = !!preview && !preview.errors.length && !!preview.entries.length;
  const confirmed = ready && confirmation === preview;

  useEffect(() => {
    setConfirmation(null);
    setFailure("");
    setResult(null);
    if (!files.length || !car) return;
    const controller = new AbortController();
    inspect(files, car, journal, controller.signal).then(
      (preview) => {
        if (!controller.signal.aborted) setResult({ files, car, preview });
      },
      () => {
        if (!controller.signal.aborted)
          setResult({
            files,
            car,
            preview: {
              entries: [],
              skipped: 0,
              errors: [
                "Не вдалося перевірити дублікати. Оновіть журнал і повторіть спробу.",
              ],
            },
          });
      },
    );
    return () => controller.abort();
  }, [files, car, journal]);

  function addFiles(list: FileList | null) {
    if (!list?.length || saving) return;
    const added = Array.from(list);
    setFiles((previous) => [...previous, ...added]);
  }

  async function submit() {
    if (!confirmed || !car || !preview || saving) return;
    setSaving(true);
    setFailure("");
    try {
      await save(
        car,
        preview.entries.map((e) => e.row),
      );
      close();
    } catch {
      setConfirmation(null);
      setFailure(
        "Не вдалося підтвердити збереження. Оновіть журнал перед повторним імпортом, щоб перевірити дублікати.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open
      fullWidth
      maxWidth="sm"
      fullScreen={mobile}
      aria-labelledby="import-title"
      onClose={(_, reason) => {
        if (!saving && reason !== "backdropClick") close();
      }}
    >
      <DialogTitle id="import-title">Імпорт записів</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2} sx={{ pt: 1, overflowWrap: "anywhere" }}>
          <TextField
            select
            fullWidth
            size="small"
            label="Автомобіль"
            value={car?.vehicle_id ?? ""}
            disabled={saving || locked || cars.length <= 1}
            onChange={(e) => setVehicle(e.target.value)}
          >
            {cars.map((c) => (
              <MenuItem key={c.vehicle_id} value={c.vehicle_id}>
                {c.vehicle_name}
                {c.plate ? " · " + c.plate : ""}
              </MenuItem>
            ))}
          </TextField>
          {!car && <Alert severity="info">Виберіть авто для імпорту.</Alert>}
          <Box
            onDragOver={(e) => {
              e.preventDefault();
              if (!saving) setDrag(true);
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDrag(false);
              addFiles(e.dataTransfer.files);
            }}
            sx={{
              textAlign: "center",
              border: "1.5px dashed",
              borderColor: drag ? "var(--accent)" : "var(--edge)",
              borderRadius: "var(--shape)",
              bgcolor: drag ? "var(--tint)" : "var(--canvas)",
              p: 2,
            }}
          >
            <input
              type="file"
              hidden
              multiple
              ref={picker}
              accept=".csv,.json"
              onChange={(e) => {
                addFiles(e.target.files);
                e.target.value = "";
              }}
            />
            <Button
              variant="outlined"
              disabled={saving}
              onClick={() => picker.current?.click()}
            >
              Вибрати файли
            </Button>
            <Typography variant="body2" sx={{ mt: 1 }}>
              або перетягніть сюди файли CSV чи JSON
            </Typography>
            <Typography variant="caption" color="text.secondary">
              Разом до 500 записів і 4 МіБ · UTF-8
            </Typography>
          </Box>
          <Stack direction="row" spacing={1} justifyContent="center">
            <Button size="small" onClick={() => download("csv")}>
              Завантажити шаблон CSV
            </Button>
            <Button size="small" onClick={() => download("json")}>
              Завантажити шаблон JSON
            </Button>
          </Stack>
          {!!files.length && (
            <Stack direction="row" useFlexGap flexWrap="wrap" gap={1}>
              {files.map((file, i) => (
                <Chip
                  key={i}
                  label={file.name}
                  title={file.name}
                  disabled={saving}
                  onDelete={() => setFiles(files.filter((_, idx) => idx !== i))}
                />
              ))}
            </Stack>
          )}
          {!!files.length && !!car && !preview && (
            <Box role="status">
              Перевіряємо файли й журнал…
              <LinearProgress sx={{ mt: 1 }} />
            </Box>
          )}
          {preview && (
            <>
              <Typography role="status" fontWeight={700}>
                Нових записів — {preview.entries.length} · Пропущено дублікатів
                — {preview.skipped}
              </Typography>
              {!!preview.errors.length && (
                <Alert
                  severity="error"
                  sx={{ maxHeight: 190, overflow: "auto" }}
                >
                  Виправте помилки, щоб продовжити ({preview.errors.length}).
                  {preview.errors.slice(0, 50).map((message, i) => (
                    <div key={i}>{message}</div>
                  ))}
                  {preview.errors.length > 50 && (
                    <div>Показано перші 50 помилок.</div>
                  )}
                </Alert>
              )}
              {preview.entries.some((e) => e.warning) && (
                <Alert severity="warning">
                  Перевірте показники пробігу, виділені нижче.
                </Alert>
              )}
              {!!preview.entries.length && (
                <Box
                  component="ol"
                  aria-label="Попередній перегляд"
                  tabIndex={0}
                  sx={{
                    listStyle: "none",
                    p: 0,
                    maxHeight: 300,
                    overflow: "auto",
                  }}
                >
                  {preview.entries.map(({ row, file, warning }, i) => (
                    <Box
                      component="li"
                      key={i}
                      sx={{ py: 1, borderTop: "1px solid var(--edge)" }}
                    >
                      <Typography variant="caption" color="text.secondary">
                        {displayDate(row.date)} ·{" "}
                        {eventKinds[row.kind]} · {file}
                      </Typography>
                      <Stack
                        direction="row"
                        justifyContent="space-between"
                        gap={1}
                        flexWrap="wrap"
                      >
                        <strong>{row.title}</strong>
                        {row.paid != null && (
                          <span>{money.format(row.paid)}</span>
                        )}
                      </Stack>
                      <Typography variant="body2">
                        {[
                          row.category,
                          row.source,
                          row.liters != null
                            ? row.liters.toLocaleString("uk-UA") + " л"
                            : "",
                          row.odometer_km != null
                            ? row.odometer_km.toLocaleString("uk-UA") + " км"
                            : "",
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </Typography>
                      {warning && (
                        <Alert severity="warning" sx={{ mt: 1 }}>
                          {warning}
                        </Alert>
                      )}
                    </Box>
                  ))}
                </Box>
              )}
              {ready && (
                <FormControlLabel
                  control={
                    <Checkbox
                      checked={confirmed}
                      disabled={saving}
                      onChange={(e) =>
                        setConfirmation(e.target.checked ? preview : null)
                      }
                    />
                  }
                  label={
                    "Підтверджую імпорт у журнал «" + car?.vehicle_name + "»"
                  }
                />
              )}
            </>
          )}
          {failure && <Alert severity="error">{failure}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ p: 2 }}>
        <Button color="inherit" disabled={saving} onClick={close}>
          Скасувати
        </Button>
        <Button
          variant="contained"
          disabled={!confirmed || saving}
          onClick={submit}
        >
          {saving ? "Імпортуємо…" : "Імпортувати"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
