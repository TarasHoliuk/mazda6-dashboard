import { useEffect, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  LinearProgress,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import CalendarField from "./CalendarField";
import { PAGE, type Journal } from "./journal";
import type { Expense, Vehicle } from "./types";

const kinds: Record<Expense["kind"], string> = {
  expense: "Витрата",
  parts: "Придбання запчастин",
  visit: "Візит на СТО",
  fuel: "Заправка",
  mileage: "Пробіг",
};

function cell(value: string | number | null | undefined) {
  if (typeof value === "number") return String(value).replace(".", ",");
  const text = value ?? "";
  // Quoting alone does not prevent spreadsheet programs from running formulas.
  const prefix = /^(?:[\t\r\n]|[\s\p{Cf}]*[=+@\-＝＋＠－])/u.test(text)
    ? "'"
    : "";
  return '"' + prefix + text.replaceAll('"', '""') + '"';
}

function csv(rows: Expense[]) {
  const headings = [
    "Дата",
    "Тип",
    "Назва",
    "Категорія",
    "Теги",
    "Джерело платежу",
    "Статус",
    "Сума, ₴",
    "Пробіг, км",
    "АЗС",
    "Літри",
    "СТО",
    "Опис візиту",
    "Роботи, ₴",
    "Запчастини, ₴",
    "Роботи (JSON)",
    "Запчастини (JSON)",
    "Коментарі",
    "Примітка",
  ];
  const lines = rows.map((r) => {
    const v = r.visit;
    const parts = v?.parts ?? r.parts;
    return [
      r.date,
      kinds[r.kind],
      r.title,
      r.category,
      r.tags.join(" | "),
      r.source,
      r.status,
      r.paid,
      r.odometer_km ?? v?.odometer_km,
      r.station,
      r.liters,
      v?.service,
      v?.description,
      v?.labor_total_uah,
      v?.parts_total_uah,
      v?.labor.length ? JSON.stringify(v.labor) : "",
      parts.length ? JSON.stringify(parts) : "",
      [...new Set([...r.comments, ...(v?.comments ?? [])])].join("\n"),
      r.note,
    ];
  });
  return (
    "\uFEFF" +
    [headings, ...lines].map((line) => line.map(cell).join(";")).join("\r\n")
  );
}

function save(rows: Expense[], format: string) {
  const spreadsheet = format === "csv";
  const blob = new Blob(
    [spreadsheet ? csv(rows) : JSON.stringify(rows, null, 2)],
    {
      type: spreadsheet ? "text/csv;charset=utf-8" : "application/json",
    },
  );
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download =
    "journal-" + new Date().toISOString().slice(0, 10) + "." + format;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

const empty = {
  from: "",
  to: "",
  kind: "",
  category: "",
  tag: "",
  source: "",
  status: "",
};

export default function ExportDialog({
  car,
  journal,
  close,
}: {
  car: Vehicle;
  journal: Journal | null;
  close: () => void;
}) {
  const [format, setFormat] = useState("csv");
  const [filter, setFilter] = useState(empty);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState("");
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const busy = progress !== null;
  const { items, services } = car.ledger;
  const rows = items.filter(
    (r) =>
      (!filter.kind || filter.kind === r.kind) &&
      (!filter.category || filter.category === r.category) &&
      (!filter.tag || r.tags.includes(filter.tag)) &&
      (!filter.source || filter.source === r.source) &&
      (!filter.status || filter.status === r.status) &&
      ((!filter.from && !filter.to) ||
        (/^\d{4}-\d{2}-\d{2}$/.test(r.date) &&
          (!filter.from || r.date >= filter.from) &&
          (!filter.to || r.date <= filter.to))),
  );
  function update(key: keyof typeof filter, value: string) {
    setError("");
    setFilter((old) => ({ ...old, [key]: value }));
  }
  async function download() {
    setProgress(0);
    setError("");
    try {
      const result: Expense[] = [];
      const visits = new Map(services.map((v) => [v.expense_id, v]));
      for (let i = 0; i < rows.length; i += PAGE) {
        const batch = rows.slice(i, i + PAGE);
        const full = journal
          ? await journal.page(car.vehicle_id, batch)
          : batch.map((r) => ({
              ...r,
              visit: r.visit ?? visits.get(r.id) ?? null,
            }));
        if (!active.current) return;
        if (full.length !== batch.length) throw new Error("Incomplete page");
        result.push(...full);
        setProgress(result.length);
      }
      save(result, format);
      close();
    } catch {
      if (active.current)
        setError(
          "Не вдалося підготувати всі записи. Оновіть журнал і повторіть спробу.",
        );
    } finally {
      if (active.current) setProgress(null);
    }
  }
  const options = (values: string[]) =>
    Array.from(new Set(values.filter(Boolean))).sort((a, b) =>
      a.localeCompare(b, "uk"),
    );
  const fields = [
    ["kind", "Тип запису", Object.keys(kinds)],
    ["category", "Категорія", options(items.map((r) => r.category))],
    ["tag", "Тег", options(items.flatMap((r) => r.tags))],
    ["source", "Джерело платежу", options(items.map((r) => r.source))],
    ["status", "Статус", options(items.map((r) => r.status))],
  ] as const;
  return (
    <Dialog
      open
      fullWidth
      maxWidth="sm"
      onClose={close}
      aria-labelledby="export-title"
    >
      <DialogTitle id="export-title">Експорт журналу</DialogTitle>
      <DialogContent>
        <Stack spacing={2.5}>
          <Typography variant="body2" color="text.secondary">
            Файл створюється на вашому пристрої. Без фільтрів увійдуть усі
            записи цього авто, включно з роботами, запчастинами й коментарями.
          </Typography>
          <Box
            component="fieldset"
            disabled={busy}
            sx={{
              border: 0,
              p: 0,
              m: 0,
              minWidth: 0,
              display: "grid",
              gap: 2.5,
              gridTemplateColumns: {
                xs: "minmax(0,1fr)",
                sm: "repeat(2,minmax(0,1fr))",
              },
            }}
          >
            <CalendarField
              label="Дата від"
              value={filter.from}
              change={(date) => update("from", date)}
            />
            <CalendarField
              label="Дата до"
              value={filter.to}
              change={(date) => update("to", date)}
            />
            {fields.map(([key, label, values]) => (
              <TextField
                key={key}
                select
                size="small"
                disabled={busy}
                label={label}
                value={filter[key]}
                onChange={(e) => update(key, e.target.value)}
                InputLabelProps={{ shrink: true }}
                SelectProps={{ displayEmpty: true }}
              >
                <MenuItem value="">Усі</MenuItem>
                {values.map((value) => (
                  <MenuItem key={value} value={value}>
                    {key === "kind" ? kinds[value as Expense["kind"]] : value}
                  </MenuItem>
                ))}
              </TextField>
            ))}
            <TextField
              select
              label="Формат файлу"
              disabled={busy}
              size="small"
              value={format}
              onChange={(e) => setFormat(e.target.value)}
            >
              <MenuItem value="csv">CSV · для таблиць</MenuItem>
              <MenuItem value="json">JSON · повні дані</MenuItem>
            </TextField>
          </Box>
          {(filter.from || filter.to) && (
            <Typography variant="caption">
              Обидві дати включно. Записи без точної дати не входять у вибраний
              період.
            </Typography>
          )}
          {filter.from && filter.to && filter.from > filter.to && (
            <Alert severity="warning">
              Кінцева дата має бути не раніше початкової.
            </Alert>
          )}
          <Typography role="status" variant="body2">
            {busy
              ? "Підготовлено " + progress + " із " + rows.length
              : "Вибрано записів " + rows.length + " із " + items.length}
          </Typography>
          {busy && (
            <LinearProgress
              aria-label="Підготовка файлу"
              variant="determinate"
              value={(100 * progress) / rows.length}
            />
          )}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={close}>Скасувати</Button>
        <Button
          variant="contained"
          disabled={busy || !rows.length}
          onClick={(e) => {
            const invalid = e.currentTarget
              .closest('[role="dialog"]')
              ?.querySelector<HTMLInputElement>(
                'fieldset input[aria-invalid="true"]',
              );
            if (invalid) {
              invalid.focus();
              setError("Перевірте дату або очистіть поле.");
              return;
            }
            void download();
          }}
        >
          Завантажити {format.toUpperCase()}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
