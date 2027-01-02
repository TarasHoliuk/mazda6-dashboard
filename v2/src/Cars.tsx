import { VinLookup } from "./VehicleLookup";
import { plateValue, validPlate, validVin } from "./carIds";
import { useState, type FormEvent } from "react";
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  Switch,
  TextField,
  Tooltip,
  useMediaQuery,
} from "@mui/material";
import dayjs from "dayjs";
import CalendarField from "./CalendarField";
import type { Vehicle } from "./types";
import CarPhoto from "./CarPhoto";
import type { SupabaseClient } from "@supabase/supabase-js";
import "./cars.css";

type Props = {
  summary: (v: Vehicle) => React.ReactNode;
  cars: Vehicle[];
  owner: string;
  client: SupabaseClient | null;
  onImport: (car: Vehicle) => void;
  save: (car: Vehicle, initial?: { date: string; km: number }) => Promise<void>;
  remove: (car: Vehicle) => Promise<void>;
  onExport: (car: Vehicle) => void;
};

export function lastReading(car: Vehicle) {
  let last: { date: string; km: number } | undefined;
  for (const { date, odometer_km: km } of car.ledger.items) {
    if (km == null || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    if (!last || date > last.date || (date === last.date && km > last.km))
      last = { date, km };
  }
  return last;
}

function Reading({ car }: { car: Vehicle }) {
  const last = lastReading(car);
  const note = last
    ? "Останній показник за " +
      dayjs(last.date).format("DD.MM.YYYY") +
      ". Щоб оновити пробіг, додайте запис «Пробіг»."
    : "Щоб указати пробіг, додайте запис із показником одометра та датою.";
  return (
    <Tooltip title={<span>{note}</span>} describeChild>
      <span className="car-reading" tabIndex={0}>
        {last ? last.km.toLocaleString("uk-UA") + " км" : "Немає даних"}
        <span aria-hidden="true">i</span>
      </span>
    </Tooltip>
  );
}

export function CarForm({
  car,
  save,
  close,
}: {
  car: Vehicle;
  save: Props["save"];
  close: () => void;
}) {
  const compact = useMediaQuery("(max-width:600px)");
  const creating = !car.vehicle_id;
  const legacy = !creating && !car.make && !car.model;
  const [draft, setDraft] = useState({
    make: car.make ?? "",
    model: car.model ?? "",
    engine: car.engine ?? "",
    transmission: car.transmission ?? "",
    variant: car.variant ?? "",
    year: String(car.year ?? ""),
    vin: car.vin ?? "",
    plate: car.plate ?? "",
    tank: String(car.tank_l ?? "").replace(".", ","),
    km: "",
    date: dayjs().format("YYYY-MM-DD"),
  });
  const [active, setActive] = useState(car.active ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [seen, setSeen] = useState<Set<string>>(new Set());
  const [submitted, setSubmitted] = useState(false);
  const make = draft.make.trim(),
    model = draft.model.trim();
  const needName = !legacy || !!make || !!model;
  const vin = draft.vin.trim().toUpperCase();
  const tank = draft.tank.trim().replace(",", ".");
  const year = draft.year.trim(),
    maxYear = new Date().getFullYear() + 1;
  const km = draft.km.trim();
  const errors: Partial<Record<keyof typeof draft, string>> = {};
  if (needName && !make) errors.make = "Укажіть марку";
  if (needName && !model) errors.model = "Укажіть модель";
  if (year && (!/^\d{4}$/.test(year) || +year < 1886 || +year > maxYear))
    errors.year = "Від 1886 до " + maxYear;
  const samePlate = draft.plate === car.plate;
  if (vin !== car.vin && !validVin(vin))
    errors.vin = "Потрібно 17 символів без I, O, Q. Останні 4 — цифри.";
  if (!samePlate && !validPlate(draft.plate))
    errors.plate =
      "Перевірте номер. Наприклад, АА 1234 ВК, 11 АА 1234 або Т1 АА 1234.";
  if (
    tank &&
    (!/^\d{1,6}(?:\.\d{1,3})?$/.test(tank) || +tank <= 0 || +tank > 10000)
  )
    errors.tank = "Від 0,001 до 10 000 л";
  if (km && !/^\d{1,9}$/.test(km))
    errors.km = "Ціле число від 0 до 999 999 999";
  if (km && !draft.date) errors.date = "Укажіть дату показника";

  function update(key: keyof typeof draft, value: string) {
    setDraft((prev) => ({ ...prev, [key]: value }));
    setError("");
  }
  function field(
    key: keyof typeof draft,
    label: string,
    maxLength: number,
    required = false,
  ) {
    const message = seen.has(key) || submitted ? errors[key] : undefined;
    return (
      <TextField
        label={label}
        size="small"
        fullWidth
        required={required}
        value={draft[key]}
        onChange={(e) =>
          update(
            key,
            key === "vin" || key === "plate"
              ? e.target.value.toUpperCase()
              : e.target.value,
          )
        }
        slotProps={{
          htmlInput: {
            maxLength: key === "vin" || key === "plate" ? undefined : maxLength,
            inputMode:
              key === "tank"
                ? "decimal"
                : key === "year" || key === "km"
                  ? "numeric"
                  : "text",
          },
        }}
        onBlur={() => setSeen((prev) => new Set(prev).add(key))}
        error={!!message}
        helperText={
          message ??
          (key === "plate"
            ? "АА 1234 ВК, 11 АА 1234 або Т1 АА 1234"
            : key === "vin"
              ? "17 символів латиницею та цифрами"
              : undefined)
        }
      />
    );
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setSubmitted(true);
    if (Object.keys(errors).length) {
      const form = e.currentTarget;
      requestAnimationFrame(() =>
        form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
      );
      return;
    }
    setBusy(true);
    try {
      await save(
        {
          ...car,
          vehicle_name: needName ? make + " " + model : car.vehicle_name,
          make: make || null,
          model: model || null,
          engine: draft.engine.trim() || null,
          transmission: draft.transmission.trim() || null,
          variant: draft.variant.trim() || null,
          vin: vin || null,
          plate: (samePlate ? car.plate : plateValue(draft.plate)) || null,
          year: year ? +year : null,
          tank_l: tank ? +tank : null,
          active,
        },
        creating && km !== "" ? { date: draft.date, km: +km } : undefined,
      );
      close();
    } catch (err) {
      setError(
        typeof err === "object" && err && "code" in err && err.code === "PT409"
          ? "Дані авто змінилися. Оновіть сторінку та повторіть спробу."
          : "Не вдалося зберегти авто. Перевірте дані та з’єднання й повторіть спробу.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      fullWidth
      fullScreen={compact}
      maxWidth="sm"
      aria-labelledby="car-form-title"
      onClose={(_, reason) => {
        if (!busy && reason !== "backdropClick") close();
      }}
    >
      <Box component="form" className="car-form" noValidate onSubmit={submit}>
        <DialogTitle id="car-form-title">
          {creating ? "Додати авто" : "Редагувати авто"}
        </DialogTitle>
        <DialogContent dividers>
          <fieldset disabled={busy}>
            {legacy && (
              <p>
                Поточна назва — <strong>{car.vehicle_name}</strong>. Щоб її
                зберегти, залиште марку й модель порожніми.
              </p>
            )}
            <div className="car-fields">
              {field("make", "Марка", 48, needName)}
              {field("model", "Модель", 48, needName)}
            </div>
            <div className="car-fields">
              {field("year", "Рік випуску", 4)}
              {field("tank", "Об’єм бака, л", 10)}
            </div>
            <div className="car-fields">
              {field("engine", "Двигун", 100)}
              {field("transmission", "Коробка передач", 100)}
            </div>
            {field("variant", "Модифікація", 100)}
            {field("plate", "Номерний знак", 20)}
            {field("vin", "VIN", 17)}
            <VinLookup
              key={vin}
              vin={vin}
              plate={draft.plate}
              apply={(fields) =>
                setDraft((old) => ({
                  ...old,
                  ...Object.fromEntries(
                    Object.entries(fields).filter(
                      ([k, v]) =>
                        !old[k as keyof typeof old] &&
                        v.length <=
                          (k === "year"
                            ? 4
                            : k === "make" || k === "model"
                              ? 48
                              : 100),
                    ),
                  ),
                }))
              }
            />
            {creating ? (
              <>
                <p>Початковий пробіг можна додати пізніше в журналі.</p>
                <div className="car-fields">
                  {field("km", "Початковий пробіг, км", 9)}
                  {km !== "" && (
                    <CalendarField
                      required
                      label="Дата показника"
                      value={draft.date}
                      change={(date) => update("date", date)}
                      helperText={submitted ? errors.date : undefined}
                    />
                  )}
                </div>
              </>
            ) : (
              <div className="car-row">
                Останній пробіг <Reading car={car} />
              </div>
            )}
            <FormControlLabel
              label="Активне авто"
              control={
                <Switch
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                />
              }
            />
          </fieldset>
          {error && <Alert severity="error">{error}</Alert>}
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button color="inherit" disabled={busy} onClick={close}>
            Скасувати
          </Button>
          <Button variant="contained" type="submit" disabled={busy}>
            {busy ? "Збереження…" : "Зберегти"}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}

function DeleteCar({
  car,
  close,
  remove,
}: {
  car: Vehicle;
  close: () => void;
  remove: Props["remove"];
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function confirm() {
    if (busy) return;
    setBusy(true);
    try {
      await remove(car);
      close();
    } catch (e) {
      setBusy(false);
      setError(
        typeof e === "object" && e && "code" in e && e.code === "PT409"
          ? "Дані авто або журнал змінилися. Оновіть сторінку й перевірте записи."
          : "Не вдалося підтвердити видалення. Оновіть сторінку й перевірте список авто.",
      );
    }
  }
  return (
    <Dialog
      open
      maxWidth="xs"
      fullWidth
      onClose={busy ? undefined : close}
      aria-labelledby="delete-car-title"
      aria-describedby="delete-car-note"
    >
      <DialogTitle id="delete-car-title" sx={{ overflowWrap: "anywhere" }}>
        Видалити {car.vehicle_name}
        {car.plate ? " · " + car.plate : ""}?
      </DialogTitle>
      <DialogContent>
        <div id="delete-car-note">
          Разом з авто буде видалено його фото та всі записи його журналу (
          {car.ledger.items.length}), зокрема витрати, заправки, пробіг, історію
          ТО й коментарі. <strong>Цю дію не можна скасувати.</strong>
        </div>
        {error && (
          <Alert severity="error" sx={{ mt: 2 }}>
            {error}
          </Alert>
        )}
      </DialogContent>
      <DialogActions sx={{ p: 2, flexWrap: "wrap", gap: 1 }}>
        <Button autoFocus disabled={busy} onClick={close}>
          Скасувати
        </Button>
        <Button
          color="error"
          variant="contained"
          disabled={busy || !!error}
          onClick={confirm}
          sx={{
            "&.MuiButton-root.MuiButton-containedError": {
              backgroundColor: busy || error ? undefined : "#ba2839",
            },
          }}
        >
          {busy ? "Видалення…" : "Видалити авто"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export function ImportButton({
  onClick,
  name,
}: {
  onClick: () => void;
  name?: string;
}) {
  return (
    <Tooltip title="Імпортувати записи">
      <IconButton
        onClick={onClick}
        className="import-events"
        aria-label={"Імпортувати записи" + (name ? " · " + name : "")}
      >
        <svg
          width="22"
          height="22"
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
      </IconButton>
    </Tooltip>
  );
}
export default function Cars({
  summary,
  cars,
  save,
  remove,
  onExport,
  client,
  owner,
  onImport,
}: Props) {
  const [deleting, setDeleting] = useState<Vehicle | null>(null);
  const [editing, setEditing] = useState<Vehicle | null>(null);
  return (
    <section className="car-section" aria-labelledby="cars-title">
      <div className="car-row">
        <h2 id="cars-title">Гараж · {cars.length}</h2>
        <Button
          variant="contained"
          onClick={() =>
            setEditing({
              vehicle_id: "",
              vehicle_name: "",
              ledger: { items: [], services: [], drive: [] },
            })
          }
        >
          Додати авто
        </Button>
      </div>
      {!cars.length && <p>Додайте перше авто, щоб почати вести журнал.</p>}
      <div className="car-list">
        {cars.map((car) => (
          <article key={car.vehicle_id} className="car-tile">
            <div className="car-row">
              <h3 style={{ overflowWrap: "anywhere" }}>{car.vehicle_name}</h3>
              <span className="car-state" data-active={car.active !== false}>
                {car.active === false ? "Неактивне" : "Активне"}
              </span>
            </div>
            <CarPhoto client={client} car={car} owner={owner} />
            <dl>
              <div>
                <dt>Пробіг</dt>
                <dd>
                  <Reading car={car} />
                </dd>
              </div>
              <div>
                <dt>Рік випуску</dt>
                <dd>{car.year ?? "—"}</dd>
              </div>
              <div>
                <dt>Об’єм бака</dt>
                <dd>
                  {car.tank_l != null
                    ? car.tank_l.toLocaleString("uk-UA") + " л"
                    : "—"}
                </dd>
              </div>
              <div>
                <dt>Номерний знак</dt>
                <dd>{car.plate || "—"}</dd>
              </div>
              <div>
                <dt>VIN</dt>
                <dd>{car.vin || "—"}</dd>
              </div>
              {car.engine && (
                <div>
                  <dt>Двигун</dt>
                  <dd>{car.engine}</dd>
                </div>
              )}
              {car.transmission && (
                <div>
                  <dt>Коробка</dt>
                  <dd>{car.transmission}</dd>
                </div>
              )}
              {car.variant && (
                <div>
                  <dt>Модифікація</dt>
                  <dd>{car.variant}</dd>
                </div>
              )}
            </dl>
            {summary(car)}
            <div className="car-row">
              <Button variant="outlined" onClick={() => setEditing(car)}>
                Редагувати
              </Button>
              <div style={{ display: "flex", gap: 4 }}>
                <ImportButton
                  onClick={() => onImport(car)}
                  name={car.vehicle_name}
                />
                <Tooltip title="Експортувати журнал авто">
                  <IconButton
                    aria-label={"Експортувати журнал авто " + car.vehicle_name}
                    onClick={() => onExport(car)}
                  >
                    <svg
                      width="22"
                      height="22"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5" />
                    </svg>
                  </IconButton>
                </Tooltip>
                <Tooltip title="Видалити авто">
                  <IconButton
                    color="error"
                    aria-label={"Видалити авто " + car.vehicle_name}
                    onClick={() => setDeleting(car)}
                  >
                    <svg
                      width="21"
                      height="21"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M3 6h18 M9 6V3h6v3 M5 6l1 14a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1l1-14 M10 10v7 M14 10v7" />
                    </svg>
                  </IconButton>
                </Tooltip>
              </div>
            </div>
          </article>
        ))}
      </div>
      {deleting && (
        <DeleteCar
          car={deleting}
          remove={remove}
          close={() => setDeleting(null)}
        />
      )}
      {editing && (
        <CarForm car={editing} save={save} close={() => setEditing(null)} />
      )}
    </section>
  );
}
