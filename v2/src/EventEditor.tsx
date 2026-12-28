import { forwardRef, type ComponentPropsWithoutRef } from "react";
import { Tooltip } from "@mui/material";
import CalendarField from "./CalendarField";
import { odometerWarning } from "./odometer";
import { useRef, useState, type FormEvent } from "react";
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  MenuItem,
  Stack,
  TextField,
  Typography,
  useMediaQuery,
} from "@mui/material";
import {
  eventKinds,
  lineTotal,
  newPart,
  parseDraft,
  startDraft,
  type Draft,
} from "./eventDraft";
import type { Expense, Vehicle } from "./types";

const ClearControl = forwardRef<
  HTMLButtonElement,
  ComponentPropsWithoutRef<"button">
>(({ title, ...props }, ref) => (
  <Tooltip title="Очистити">
    <button {...props} type="button" ref={ref} />
  </Tooltip>
));
const clearSlot = {
  clearIndicator: {
    component: ClearControl,
    title: undefined,
    "aria-label": "Очистити",
  },
};

type Props = {
  car: Vehicle;
  vehiclePicker?: React.ReactNode;
  attachments?: React.ReactNode;
  draft?: Draft;
  keep?: (draft: Draft) => Promise<void>;
  seed?: Expense;
  flexible?: boolean;
  revisionPreview?: boolean;
  initial?: Expense;
  onClose: () => void;
  onSave: (event: Expense) => Promise<void>;
};
const unique = (arr: string[]) => [...new Set(arr.filter(Boolean))];
const grid = {
  display: "grid",
  gap: 2,
  gridTemplateColumns: { xs: "minmax(0,1fr)", sm: "repeat(2,minmax(0,1fr))" },
};
const smallGrid = { ...grid, gridTemplateColumns: "repeat(2,minmax(0,1fr))" };
const format = (value: number) =>
  value.toLocaleString("uk-UA", {
    maximumFractionDigits: 2,
    minimumFractionDigits: 2,
  });

function partialDate(date: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(date)) return date || "не вказано";
  return new Intl.DateTimeFormat("uk-UA", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(date + "-01T00:00:00Z"));
}

export default function EventEditor({
  car,
  vehiclePicker,
  initial,
  revisionPreview,
  seed,
  flexible,
  attachments,
  draft,
  keep,
  onClose,
  onSave,
}: Props) {
  const compact = useMediaQuery("(max-width:600px)");
  const form = useRef<HTMLFormElement>(null);
  const [d, setDraft] = useState(() => draft ?? startDraft(initial ?? seed));
  const [tag, setTag] = useState("");
  const [seen, setSeen] = useState<Record<string, boolean>>({});
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [replaceDate, setReplaceDate] = useState(false);
  const [pending, setPending] = useState({ vehicle: "", text: "" });
  const confirmation = pending.vehicle === car.vehicle_id ? pending.text : "";
  const { items, services } = car.ledger;
  const visit = d.kind === "visit";
  const fuel = d.kind === "fuel";
  const purchase = d.kind === "parts";
  const changingType = initial && initial.kind !== d.kind;
  const missingDate = initial && !/^\d{4}-\d{2}-\d{2}$/.test(initial.date);
  const { event, errors } = parseDraft(
    { ...d, tags: tag.trim() ? [...d.tags, tag] : d.tags },
    initial,
  );
  const update = (patch: Partial<Draft>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
    setFailure("");
    setPending({ vehicle: "", text: "" });
  };
  function field(key: string) {
    const message = (attempted || seen[key]) && errors[key];
    return {
      fullWidth: true,
      size: "small" as const,
      onBlur: () => setSeen((old) => ({ ...old, [key]: true })),
      error: Boolean(message),
      helperText: message || undefined,
    };
  }
  function choose(
    key: "fuel_type" | "category" | "station" | "source" | "service",
    label: string,
    options: string[],
  ) {
    return (
      <Autocomplete
        slotProps={clearSlot}
        freeSolo
        size="small"
        options={unique(options)}
        inputValue={d[key]}
        value={d[key] || null}
        onInputChange={(_, value, reason) => {
          if (reason !== "reset") update({ [key]: value });
        }}
        onChange={(_, value) => update({ [key]: value ?? "" })}
        renderInput={(params) => (
          <TextField
            {...params}
            {...field(key)}
            required={key !== "fuel_type"}
            label={label}
            placeholder="Виберіть або введіть"
          />
        )}
      />
    );
  }
  function amount(
    key: string,
    label: string,
    value: string,
    change: (v: string) => void,
    required = false,
    placeholder?: string,
  ) {
    return (
      <TextField
        {...field(key)}
        label={label}
        required={required}
        value={value}
        onChange={(e) => change(e.target.value)}
        placeholder={placeholder}
        slotProps={{
          htmlInput: { inputMode: key === "odometer" ? "numeric" : "decimal" },
        }}
      />
    );
  }
  function editPart(i: number, patch: Partial<Draft["parts"][number]>) {
    const parts = d.parts.slice();
    const prev = parts[i];
    // Keep an explicit invoice amount (for example a discount) separate from the calculated amount.
    if (
      (patch.quantity != null || patch.price != null) &&
      prev.amount === lineTotal(prev)
    )
      patch.amount = "";
    parts[i] = { ...prev, ...patch };
    update({ parts });
  }
  function editLabor(i: number, patch: Partial<Draft["labor"][number]>) {
    const labor = d.labor.slice();
    labor[i] = { ...labor[i], ...patch };
    update({ labor });
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setAttempted(true);
    if (Object.keys(errors).length) {
      requestAnimationFrame(() =>
        form.current
          ?.querySelector<HTMLElement>('[aria-invalid="true"]')
          ?.focus(),
      );
      return;
    }
    const warning = [
      seed &&
        items.some((x) => x.date === event.date && x.paid === event.paid) &&
        "Є запис на цю дату й суму. Додати ще один?",
      changingType && "Підтвердьте зміну типу запису.",
      odometerWarning(event, items, initial),
    ]
      .filter(Boolean)
      .join(" ");
    if (warning && confirmation !== warning) {
      setFailure("");
      setPending({ vehicle: car.vehicle_id, text: warning });
      return;
    }
    setBusy(true);
    try {
      await onSave(event);
      onClose();
    } catch (err) {
      setFailure(
        typeof err === "object" && err && "code" in err && err.code === "PT409"
          ? "Цей запис змінився. Оновіть журнал, перш ніж повторити спробу."
          : err instanceof Error && /[а-яіїє]/i.test(err.message)
            ? err.message
            : "Не вдалося зберегти запис. Перевірте з’єднання й повторіть спробу.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      fullScreen={compact}
      fullWidth
      maxWidth="sm"
      onClose={(_, reason) => {
        if (!busy && reason !== "backdropClick") onClose();
      }}
      aria-labelledby="event-editor-title"
      className="event-editor"
      sx={{
        "& .MuiButton-root": { textTransform: "none", fontWeight: 650 },
        "& .MuiInputBase-root": { minWidth: 0 },
      }}
    >
      <Box
        component="form"
        ref={form}
        noValidate
        onSubmit={submit}
        sx={{ display: "flex", flexDirection: "column", minHeight: 0, flex: 1 }}
      >
        <DialogTitle id="event-editor-title" sx={{ fontWeight: 700, pb: 1.5 }}>
          {revisionPreview
            ? "Непідтверджене редагування"
            : seed
              ? "Не підтверджено"
              : initial
                ? "Редагувати запис"
                : "Додати запис"}
          <Typography
            component="span"
            variant="body2"
            display="block"
            color="text.secondary"
          >
            {car.vehicle_name} · * Обов’язкові поля
          </Typography>
        </DialogTitle>
        <DialogContent dividers>
          {attachments}
          <Stack
            spacing={2.4}
            component="fieldset"
            disabled={busy}
            sx={{ border: 0, p: 0, m: 0, minWidth: 0, pt: 1 }}
          >
            {vehiclePicker}
            <Box sx={grid}>
              <TextField
                size="small"
                select
                label="Тип запису"
                disabled={
                  (!!seed && !flexible) ||
                  initial?.kind === "fuel" ||
                  initial?.kind === "mileage"
                }
                required
                value={d.kind}
                onChange={(e) =>
                  update({ kind: e.target.value as Draft["kind"] })
                }
              >
                {Object.entries(eventKinds)
                  .filter(
                    ([key]) =>
                      !initial ||
                      key !== "mileage" ||
                      initial.kind === "mileage",
                  )
                  .map(([value, label]) => (
                    <MenuItem key={value} value={value}>
                      {label}
                    </MenuItem>
                  ))}
              </TextField>
              {missingDate && !replaceDate ? (
                <Stack
                  direction="row"
                  alignItems="center"
                  justifyContent="space-between"
                >
                  <Typography variant="body2">
                    Дата · {partialDate(initial.date)}
                  </Typography>
                  <Button
                    size="small"
                    onClick={() => {
                      setReplaceDate(true);
                      update({ date: "" });
                    }}
                  >
                    Уточнити
                  </Button>
                </Stack>
              ) : (
                <CalendarField
                  label="Дата"
                  required
                  value={d.date}
                  onBlur={field("date").onBlur}
                  helperText={field("date").helperText}
                  change={(date) => update({ date })}
                />
              )}
            </Box>
            {d.kind === "mileage" ? (
              amount(
                "odometer",
                "Пробіг, км",
                d.odometer,
                (odometer) => update({ odometer }),
                true,
              )
            ) : (
              <Stack spacing={2.4}>
                {changingType && (
                  <Alert severity="warning">
                    Після зміни типу поля попереднього типу, які не підходять
                    новому, буде вилучено з запису.
                  </Alert>
                )}
                {fuel && (
                  <Box sx={grid}>
                    {choose("station", "АЗС", [
                      ...items.map((x) => x.station),
                      "OKKO",
                      "UKRNAFTA",
                    ])}
                    {choose(
                      "fuel_type",
                      "Тип пального",
                      items.map((x) => x.fuel_type ?? ""),
                    )}
                    {amount(
                      "gross_uah",
                      "За пальне до знижки, ₴",
                      d.gross_uah,
                      (gross_uah) => update({ gross_uah }),
                    )}
                    {amount(
                      "liters",
                      "Обсяг, л",
                      d.liters,
                      (liters) => update({ liters }),
                      true,
                    )}
                  </Box>
                )}
                {visit &&
                  choose(
                    "service",
                    "Назва СТО",
                    services.map((x) => x.service),
                  )}
                <TextField
                  {...field("title")}
                  label="Назва"
                  required={!visit && !fuel}
                  value={d.title}
                  multiline
                  maxRows={4}
                  placeholder={
                    fuel
                      ? "За замовчуванням — назва АЗС"
                      : visit
                        ? "За замовчуванням — назва СТО"
                        : "Введіть назву позиції"
                  }
                  onChange={(e) => update({ title: e.target.value })}
                />
                {d.kind === "expense" &&
                  choose("category", "Категорія", [
                    ...items
                      .map((r) => r.category)
                      .filter((c) => c !== "СТО" && c !== "Пальне"),
                    "Паркування",
                    "Догляд за авто",
                    "Аксесуари",
                    "Страхування",
                    "Інше",
                  ])}
                <Box sx={grid}>
                  {amount(
                    "paid",
                    "Сума, ₴",
                    d.paid,
                    (paid) => update({ paid }),
                    true,
                  )}
                  {choose("source", "Джерело платежу", [
                    ...items.map((r) => r.source),
                    "Готівка",
                    "ПриватБанк",
                    "Монобанк",
                  ])}
                </Box>
                {fuel &&
                  !!event.liters &&
                  event.paid != null &&
                  event.paid > 0 &&
                  !errors.paid &&
                  !errors.liters && (
                    <Typography color="text.secondary" variant="body2">
                      Сплачено {format(event.paid / event.liters)} ₴/л
                      {event.gross_uah != null && !errors.gross_uah && (
                        <>
                          {" "}
                          · До знижки {format(
                            event.gross_uah / event.liters,
                          )}{" "}
                          ₴/л · Знижка {format(event.gross_uah - event.paid)} ₴
                        </>
                      )}
                    </Typography>
                  )}
                {(fuel || visit || d.odometer !== "") &&
                  amount("odometer", "Пробіг, км", d.odometer, (odometer) =>
                    update({ odometer }),
                  )}
                {visit && (
                  <>
                    <TextField
                      {...field("description")}
                      multiline
                      minRows={2}
                      maxRows={8}
                      label="Опис візиту"
                      value={d.description}
                      onChange={(e) => update({ description: e.target.value })}
                    />
                    <Divider />
                    <Typography fontWeight={700}>Роботи</Typography>
                    {d.labor.map((row, i) => (
                      <Box
                        key={i}
                        sx={{
                          display: "grid",
                          gap: 1.2,
                          gridTemplateColumns: {
                            xs: "1fr",
                            sm: "2fr 1fr auto",
                          },
                          alignItems: "start",
                        }}
                      >
                        <TextField
                          {...field(`labor-${i}-name`)}
                          label="Назва роботи"
                          required
                          value={row.name}
                          onChange={(e) =>
                            editLabor(i, { name: e.target.value })
                          }
                        />
                        {amount(
                          `labor-${i}-amount`,
                          "Вартість, ₴",
                          row.amount,
                          (value) => editLabor(i, { amount: value }),
                        )}
                        <Button
                          color="error"
                          aria-label={`Прибрати роботу ${i + 1}`}
                          onClick={() =>
                            update({ labor: d.labor.filter((_, j) => i !== j) })
                          }
                        >
                          Прибрати
                        </Button>
                      </Box>
                    ))}
                    <Button
                      variant="outlined"
                      disabled={d.labor.length >= 200}
                      onClick={() =>
                        update({
                          labor: [...d.labor, { name: "", amount: "" }],
                        })
                      }
                    >
                      Додати роботу
                    </Button>
                  </>
                )}
                {(visit || purchase) && (
                  <>
                    <Divider />
                    <Box>
                      <Typography fontWeight={700}>Запчастини</Typography>
                      <Typography color="text.secondary" variant="body2">
                        Список необов’язковий. Позиції входять у загальну суму
                        запису.
                      </Typography>
                    </Box>
                    {d.parts.map((row, i) => (
                      <Stack
                        spacing={2}
                        key={i}
                        sx={{
                          border: "1px solid",
                          borderColor: "divider",
                          borderRadius: 1,
                          p: 1.6,
                        }}
                      >
                        <TextField
                          {...field(`part-${i}-name`)}
                          required
                          label="Назва запчастини"
                          value={row.name}
                          onChange={(e) =>
                            editPart(i, { name: e.target.value })
                          }
                        />
                        <Box sx={smallGrid}>
                          {amount(
                            `part-${i}-quantity`,
                            "Кількість",
                            row.quantity,
                            (quantity) => editPart(i, { quantity }),
                            true,
                          )}
                          <TextField
                            {...field(`part-${i}-unit`)}
                            required
                            label="Одиниця"
                            value={row.unit}
                            onChange={(e) =>
                              editPart(i, { unit: e.target.value })
                            }
                          />
                          {amount(
                            `part-${i}-price`,
                            "Ціна, ₴",
                            row.price,
                            (price) => editPart(i, { price }),
                          )}
                          {amount(
                            `part-${i}-amount`,
                            "Разом, ₴",
                            row.amount,
                            (value) => editPart(i, { amount: value }),
                            false,
                            lineTotal(row),
                          )}
                        </Box>
                        <Stack
                          direction="row"
                          alignItems="center"
                          justifyContent="space-between"
                        >
                          <Typography variant="caption" color="text.secondary">
                            {!row.amount &&
                              lineTotal(row) &&
                              `За розрахунком — ${lineTotal(row)} ₴`}
                          </Typography>
                          <Button
                            color="error"
                            size="small"
                            aria-label={`Прибрати запчастину ${i + 1}`}
                            onClick={() =>
                              update({
                                parts: d.parts.filter((_, j) => j !== i),
                              })
                            }
                          >
                            Прибрати
                          </Button>
                        </Stack>
                      </Stack>
                    ))}
                    <Button
                      variant="outlined"
                      disabled={d.parts.length >= 200}
                      onClick={() => update({ parts: [...d.parts, newPart()] })}
                    >
                      Додати запчастину
                    </Button>
                    <Divider />
                  </>
                )}
                {event.visit && (
                  <Stack spacing={1}>
                    <Box sx={smallGrid} aria-live="polite">
                      <TextField
                        size="small"
                        label="Роботи, ₴"
                        value={format(event.visit.labor_total_uah ?? 0)}
                        slotProps={{ input: { readOnly: true } }}
                      />
                      <TextField
                        size="small"
                        label="Запчастини, ₴"
                        value={format(event.visit.parts_total_uah ?? 0)}
                        slotProps={{ input: { readOnly: true } }}
                      />
                    </Box>
                    {[...event.visit.labor, ...event.visit.parts].some(
                      (x) => x.amount_uah == null,
                    ) && (
                      <Typography variant="caption">
                        Є позиції без ціни. Для них враховано лише відомі суми.
                      </Typography>
                    )}
                  </Stack>
                )}
                <Autocomplete
                  slotProps={clearSlot}
                  multiple
                  freeSolo
                  filterSelectedOptions
                  size="small"
                  options={unique(items.flatMap((x) => x.tags))}
                  value={d.tags}
                  inputValue={tag}
                  onInputChange={(_, value) => setTag(value)}
                  onChange={(_, tags) =>
                    update({ tags: unique(tags.map((t) => t.trim())) })
                  }
                  renderInput={(params) => (
                    <TextField
                      {...params}
                      {...field("tags")}
                      label="Теги"
                      placeholder="Новий тег + Enter"
                    />
                  )}
                />
                <TextField
                  {...field("comment")}
                  label="Коментар"
                  multiline
                  minRows={2}
                  maxRows={8}
                  value={d.comment}
                  onChange={(e) => update({ comment: e.target.value })}
                />
              </Stack>
            )}
          </Stack>
        </DialogContent>
        {(failure ||
          confirmation ||
          (attempted && Object.keys(errors).length > 0)) && (
          <Alert
            severity={confirmation && !failure ? "warning" : "error"}
            sx={{ borderRadius: 0 }}
          >
            {failure || confirmation || "Перевірте виділені поля."}
          </Alert>
        )}
        <DialogActions sx={{ p: 2 }}>
          <Button disabled={busy} onClick={onClose} color="inherit">
            {seed ? "Закрити" : "Скасувати"}
          </Button>
          {keep && (
            <Button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await keep({
                    ...d,
                    tags: tag.trim() ? [...d.tags, tag] : d.tags,
                  });
                  onClose();
                } catch {
                  setFailure("Не вдалося зберегти чернетку. Спробуйте ще раз.");
                } finally {
                  setBusy(false);
                }
              }}
            >
              Зберегти чернетку
            </Button>
          )}
          <Button disabled={busy} type="submit" variant="contained">
            {busy
              ? "Збереження…"
              : confirmation
                ? changingType
                  ? "Змінити тип і зберегти"
                  : "Підтвердити й зберегти"
                : seed || revisionPreview
                  ? "Підтвердити й зберегти"
                  : "Зберегти"}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
