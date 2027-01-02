import { Schedule } from "./VehicleLookup";
import { useEffect, useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  IconButton,
  Tooltip,
  TextField,
  Stack,
  Tab,
  Tabs,
  LinearProgress,
} from "@mui/material";
import {
  Bell,
  ChevronRight,
  CircleHelp,
  Plus,
  SquarePen,
  Wrench,
} from "lucide-react";
import type { Vehicle, Expense } from "./types";
import type { Journal } from "./journal";
import { lastReading } from "./Cars";
import { startDraft } from "./eventDraft";
import EventEditor from "./EventEditor";
import {
  type Work,
  type Care,
  type Due,
  type Advice,
  defaults,
  forecast,
  performed,
  confirmed,
  visitsFor,
  assess,
  localDay,
  plusDays,
  adviceFor,
  candidatesFor,
  reportFor,
  exact,
} from "./care";
import "./care.css";

const date = (s?: string) =>
  s ? s.split("-").reverse().join(".") : "Дата невідома";
const km = (n?: number | null) =>
  n == null ? "Пробіг невідомий" : n.toLocaleString("uk-UA") + " км";
const labels = ["За планом", "Незабаром", "Час виконати", "Прострочено"];
const basic =
  "Базове ТО охоплює заміну моторної оливи та фільтрів. Точний перелік залежить від регламенту. Перевірте склад робіт у візиті.";
const summary = (row: Expense) =>
  [date(row.date), row.visit?.service || row.title, km(row.odometer_km)].join(
    " · ",
  );
const initial = (car: Vehicle) => (car.care?.jobs ? car.care : defaults());
type Model = {
  car: Vehicle;
  care: Care;
  rows: Expense[];
  dues: Due[];
  notes: Advice[];
};
type Save = (
  car: Vehicle,
  data: Care,
  ref?: Expense,
  create?: boolean,
) => Promise<void>;
type Mode = "plan" | "advice" | "state" | "alerts" | "work";
export function useCare(
  cars: Vehicle[] | null,
  journal: Journal | null,
  save: Save,
  write: (e: Expense) => Promise<void>,
) {
  const [loaded, set] = useState<{
    cars: Vehicle[];
    all: Map<string, Expense[]>;
  }>();
  const [error, fail] = useState("");
  const [attempt, retry] = useState(0);
  const [today, day] = useState(() => localDay());
  const [screen, show] = useState<{
    mode: Mode;
    car?: string;
    work?: Work;
    revision?: number;
  }>();
  const [detail, view] = useState<Expense>();
  const [create, add] = useState<"mileage" | "visit">();
  const [busy, lock] = useState(false);
  const [message, warn] = useState("");
  useEffect(() => {
    const timer = setInterval(() => day(localDay()), 60000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!cars) return;
    let stop = false;
    fail("");
    async function read(list: Vehicle[]) {
      const all = new Map<string, Expense[]>();
      for (const v of list) {
        const rows = visitsFor(v);
        const result: Expense[] = [];
        if (journal) {
          for (let i = 0; i < rows.length; i += 50) {
            if (stop) return;
            result.push(
              ...(await journal.page(v.vehicle_id, rows.slice(i, i + 50))),
            );
          }
        }
        all.set(v.vehicle_id, journal ? result : rows);
      }
      if (!stop) set({ all, cars: list });
    }
    read(cars).catch(() => {
      if (!stop) fail("Не вдалося завантажити історію ТО.");
    });
    return () => {
      stop = true;
    };
  }, [cars, journal, attempt]);
  const ready = !!loaded && loaded.cars === cars;
  const models = (cars ?? []).map((car) => {
    const care = initial(car);
    const rows = confirmed(loaded?.all.get(car.vehicle_id) ?? [], today);
    const reading = lastReading(car)?.km;
    return {
      car,
      care,
      rows,
      dues: care.jobs.map((j) => assess(j, rows, today, reading)),
      notes: adviceFor(rows, care),
    };
  });
  const current = models.find((m) => m.car.vehicle_id === screen?.car);
  const alerts = models
    .filter((m) => m.car.active !== false)
    .flatMap((m) =>
      m.dues.filter((d) => d.level && !d.hidden).map((d) => ({ m, d })),
    )
    .sort((a, b) => b.d.level - a.d.level);
  const count = ready ? alerts.filter((a) => a.d.unread).length : 0;
  const waiting = error ? (
    <Alert
      severity="warning"
      action={<Button onClick={() => retry(attempt + 1)}>Повторити</Button>}
    >
      {error}
    </Alert>
  ) : (
    <LinearProgress aria-label="Завантаження історії ТО" />
  );
  function open(mode: Mode, m?: Model, work?: Work) {
    warn("");
    show({
      mode,
      car: m?.car.vehicle_id,
      work,
      revision: m?.car.care_revision ?? 0,
    });
  }
  const bell = (
    <Tooltip title="Нагадування про ТО">
      <IconButton
        aria-label={"Сповіщення · " + count + " нових"}
        onClick={() => open("alerts")}
      >
        <Badge badgeContent={count} color="error">
          <Bell size={21} />
        </Badge>
      </IconButton>
    </Tooltip>
  );
  async function commit(action: () => Promise<void>, after?: () => void) {
    if (busy) return;
    warn("");
    lock(true);
    try {
      await action();
      after?.();
    } catch (e) {
      warn(e instanceof Error ? e.message : "Не вдалося зберегти зміни.");
    } finally {
      lock(false);
    }
  }
  function replace(m: Model, job: Work): Care {
    return {
      ...m.care,
      jobs: [...m.care.jobs.filter((j) => j.id !== job.id), job].sort(
        (a, b) =>
          ["gear", "basic"].indexOf(b.id) - ["gear", "basic"].indexOf(a.id),
      ),
    };
  }
  function update(m: Model, job: Work, ref?: Expense) {
    return save(m.car, replace(m, job), ref);
  }
  function linked(job: Work, row: Expense) {
    return {
      ...job,
      links: [...new Set([...job.links, row.id])],
      read: undefined,
      later: undefined,
    };
  }
  function note(m: Model, item: Advice, ref?: Expense) {
    void commit(() =>
      save(
        m.car,
        {
          ...m.care,
          advice: [
            ...(m.care.advice ?? []).filter((n) => n.id !== item.id),
            item,
          ],
        },
        ref,
      ),
    );
  }
  function recent(m: Model, d: Due) {
    return (
      <div className="care-last" key={d.job.id}>
        <span>
          {d.job.name}
          {d.job.id === "basic" && (
            <Tooltip title={basic} enterTouchDelay={0}>
              <IconButton size="small" aria-label={basic}>
                <CircleHelp size={15} />
              </IconButton>
            </Tooltip>
          )}
        </span>
        {d.source ? (
          <button onClick={() => view(d.source)}>
            {date(d.date)} · {km(d.km)} <ChevronRight size={14} />
          </button>
        ) : (
          <small>
            {d.date || d.km != null
              ? [d.date && date(d.date), km(d.km), "вручну"]
                  .filter(Boolean)
                  .join(" · ")
              : "Немає підтвердження"}
          </small>
        )}
      </div>
    );
  }
  function card(v: Vehicle, wide = false) {
    const m = models.find((x) => x.car.vehicle_id === v.vehicle_id);
    if (!m) return null;
    return (
      <section className={"care-summary " + (wide ? "surface care-wide" : "")}>
        <div className="care-head">
          <strong>
            <Wrench size={16} /> Останнє ТО
          </strong>
          {v.active !== false && (
            <Button size="small" onClick={() => open("plan", m)}>
              Мій план <ChevronRight size={16} />
            </Button>
          )}
        </div>
        {ready ? (
          <div className="care-pair">
            {m.dues
              .filter((x) => ["basic", "gear"].includes(x.job.id))
              .map((d) => recent(m, d))}
          </div>
        ) : (
          waiting
        )}
        {wide && (
          <div className="care-row">
            <Button onClick={() => open("advice", m)}>Рекомендації СТО</Button>
            <Button onClick={() => open("state", m)}>Стан авто</Button>
          </div>
        )}
      </section>
    );
  }
  const edited = screen?.work;
  function tile(m: Model, d: Due, alert = false) {
    const j = d.job;
    const estimate = forecast(m.car, d.atKm, today);
    return (
      <article className="care-work" key={m.car.vehicle_id + j.id}>
        <div className="care-head">
          <strong>
            {alert ? m.car.vehicle_name + " · " : ""}
            {j.name}
          </strong>
          <span className={"care-level tone" + d.level}>
            {d.hidden
              ? "Відкладено до " + date(j.later)
              : !j.km && !j.months
                ? "Без інтервалу"
                : d.left == null && d.days == null
                  ? "Бракує даних"
                  : labels[d.level]}
          </span>
        </div>
        {alert && (
          <small>
            {[m.car.plate, d.unread ? "Нове" : "Прочитано"]
              .filter(Boolean)
              .join(" · ")}
          </small>
        )}
        <div className="care-metrics">
          {j.km && (
            <div>
              <small>Кожні {km(j.km)}</small>
              <b>{km(d.atKm)}</b>
              {d.left != null ? (
                <span>
                  {d.left < 0 ? "Перевищено на " : "Залишилось "}
                  {km(Math.abs(d.left))}
                </span>
              ) : (
                "Додайте показник одометра"
              )}
            </div>
          )}
          {j.months && (
            <div>
              <small>Інтервал у місяцях · {j.months}</small>
              <b>{date(d.atDate)}</b>
              {d.days != null ? (
                <span>
                  {d.days < 0 ? "Прострочено на " : "Залишилось "}
                  {Math.abs(d.days)} дн.
                </span>
              ) : (
                "Вкажіть останню дату"
              )}
            </div>
          )}
        </div>
        {estimate && (
          <small>Оцінка дати за темпом пробігу · {date(estimate)}</small>
        )}
        {!alert && recent(m, d)}
        {j.source && (
          <p>
            <a
              href={/^https:\/\//i.test(j.source) ? j.source : undefined}
              rel="noreferrer"
              target="_blank"
            >
              Регламент
            </a>{" "}
            · {j.market} · {j.conditions}
          </p>
        )}
        <div className="care-row">
          <Button
            size="small"
            disabled={busy}
            onClick={() => {
              open("work", m, j);
            }}
          >
            {alert ? "Відкрити роботу" : "Налаштувати"}
          </Button>
          {alert && (
            <Button
              size="small"
              disabled={busy}
              onClick={() =>
                commit(() =>
                  update(m, {
                    ...j,
                    deferredKey: d.key,
                    later: plusDays(today, 7),
                    read: undefined,
                  }),
                )
              }
            >
              Нагадати пізніше · 7 днів
            </Button>
          )}
          <Button
            variant="outlined"
            size="small"
            disabled={busy}
            onClick={() => open("work", m, j)}
          >
            Підтвердити виконання
          </Button>
        </div>
      </article>
    );
  }
  const center = (
    <Stack spacing={2}>
      <div className="care-head">
        <strong>Нових · {count}</strong>
        <Button
          disabled={!count || busy}
          onClick={() =>
            commit(async () => {
              for (const m of models.filter(
                (m) => m.car.active !== false && m.dues.some((d) => d.unread),
              ))
                await save(m.car, {
                  ...m.care,
                  jobs: m.dues.map((d) =>
                    d.unread ? { ...d.job, read: d.key } : d.job,
                  ),
                });
            })
          }
        >
          Прочитати всі
        </Button>
      </div>
      {!alerts.length && (
        <p>
          Наразі немає активних нагадувань. Інтервали можна задати в плані
          кожного авто.
        </p>
      )}
      {alerts.map(({ m, d }) => tile(m, d, true))}
      {models
        .filter((m) => m.car.active !== false)
        .map((m) => (
          <Button key={m.car.vehicle_id} onClick={() => open("plan", m)}>
            Мій план · {m.car.vehicle_name} {m.car.plate}
          </Button>
        ))}
    </Stack>
  );
  const close = () => {
    if (!busy) {
      show(undefined);
      warn("");
    }
  };
  const dialog = (
    <>
      <Dialog
        open={!!screen}
        onClose={close}
        fullWidth
        maxWidth="sm"
        aria-label="Обслуговування авто"
      >
        <DialogTitle>
          {screen?.mode === "alerts"
            ? "Сповіщення"
            : current?.car.vehicle_name +
              " · " +
              (current?.car.plate || "Обслуговування")}
        </DialogTitle>
        <DialogContent dividers className="care-body">
          {message && <Alert severity="error">{message}</Alert>}
          {busy && <LinearProgress />}
          {!ready
            ? waiting
            : screen?.mode === "alerts"
              ? center
              : current && (
                  <>
                    {screen?.mode !== "work" && (
                      <Tabs
                        variant="scrollable"
                        allowScrollButtonsMobile
                        value={screen?.mode}
                        onChange={(_, mode) => open(mode, current)}
                      >
                        <Tab value="plan" label="Мій план" />
                        <Tab value="advice" label="Рекомендації СТО" />
                        <Tab value="state" label="Стан авто" />
                      </Tabs>
                    )}
                    {screen?.mode === "plan" && (
                      <Stack spacing={2} mt={2}>
                        <div className="care-head">
                          <b>{km(lastReading(current.car)?.km)}</b>
                          <Button size="small" onClick={() => add("mileage")}>
                            <SquarePen size={16} /> Оновити пробіг
                          </Button>
                        </div>
                        <small>
                          {[
                            current.car.year,
                            current.car.engine,
                            current.car.transmission,
                            current.car.variant,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </small>
                        <div className="care-row">
                          <Button
                            variant="contained"
                            startIcon={<Plus />}
                            onClick={() =>
                              open("work", current, {
                                id: crypto.randomUUID(),
                                name: "",
                                links: [],
                              })
                            }
                          >
                            Додати роботу
                          </Button>
                        </div>
                        <Schedule
                          car={current.car}
                          jobs={current.care.jobs}
                          choose={(j) => {
                            const old = current.care.jobs.find(
                              (x) => x.id === j.id,
                            );
                            open("work", current, {
                              ...old,
                              ...j,
                              name: old?.name ?? j.name,
                              links: old?.links ?? [],
                            });
                          }}
                        />
                        <small>
                          Орієнтуйтеся на перший із двох порогів. Пробіг
                          розраховано за останнім показником. Завчасність
                          нагадування можна змінити для кожної роботи.
                        </small>
                        {current.dues.map((d) => tile(current, d))}
                      </Stack>
                    )}
                    {screen?.mode === "work" &&
                      edited &&
                      screen.revision !== (current.car.care_revision ?? 0) && (
                        <Alert
                          severity="warning"
                          action={
                            <Button onClick={() => open("plan", current)}>
                              До плану
                            </Button>
                          }
                        >
                          План змінився. Відкрийте роботу повторно.
                        </Alert>
                      )}
                    {screen?.mode === "work" &&
                      edited &&
                      screen.revision === (current.car.care_revision ?? 0) && (
                        <WorkForm
                          key={edited.id}
                          work={edited}
                          model={current}
                          busy={busy}
                          today={today}
                          back={() => open("plan", current)}
                          create={() => add("visit")}
                          view={view}
                          apply={(job, row) =>
                            commit(
                              () => update(current, job, row),
                              () => open("plan", current),
                            )
                          }
                          remove={() =>
                            commit(
                              () =>
                                save(current.car, {
                                  ...current.care,
                                  jobs: current.care.jobs.filter(
                                    (j) => j.id !== edited.id,
                                  ),
                                }),
                              () => open("plan", current),
                            )
                          }
                        />
                      )}
                    {screen?.mode === "advice" && (
                      <Recommendations
                        m={current}
                        today={today}
                        view={view}
                        busy={busy}
                        change={(a, r) => note(current, a, r)}
                      />
                    )}
                    {screen?.mode === "state" && (
                      <Condition
                        m={current}
                        view={view}
                        busy={busy}
                        openNotes={() => open("advice", current)}
                        refresh={() =>
                          commit(() =>
                            save(current.car, {
                              ...current.care,
                              report: reportFor(
                                current.rows,
                                current.care,
                                new Date().toISOString(),
                              ),
                            }),
                          )
                        }
                      />
                    )}
                  </>
                )}
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={close}>
            Закрити
          </Button>
        </DialogActions>
      </Dialog>
      {detail && (
        <Dialog open fullWidth onClose={() => view(undefined)}>
          <DialogTitle>{detail.visit?.service || detail.title}</DialogTitle>
          <DialogContent dividers>
            <strong>
              {date(detail.date)} · {km(detail.odometer_km)}
            </strong>
            <p>{detail.title}</p>
            <p>{detail.visit?.description}</p>
            {detail.visit?.labor.map((l, i) => (
              <p key={i}>
                {l.name} · {l.amount_uah ?? "—"} ₴
              </p>
            ))}
            {detail.visit?.parts.map((l, i) => (
              <p key={i}>
                {l.name} · {l.quantity} {l.unit}
              </p>
            ))}
            {detail.comments.map((line, i) => (
              <p key={i}>{line}</p>
            ))}
            <b>Сплачено · {detail.paid ?? "—"} ₴</b>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => view(undefined)}>Назад</Button>
          </DialogActions>
        </Dialog>
      )}
      {create && current && (
        <EventEditor
          car={current.car}
          draft={{
            ...startDraft(),
            kind: create,
            title: create === "visit" ? (edited?.name ?? "") : "",
          }}
          onClose={() => add(undefined)}
          onSave={async (row) => {
            if (row.kind !== create)
              throw Error("Збережіть вибраний тип запису.");
            if (create === "mileage")
              return write({ ...row, vehicleId: current.car.vehicle_id });
            if (screen?.revision !== (current.car.care_revision ?? 0))
              throw Error("План змінився. Поверніться до плану.");
            if (!edited || !exact(row.date) || row.date > today)
              throw Error("Вкажіть точну дату виконання.");
            await save(
              current.car,
              replace(current, linked(edited, row)),
              row,
              true,
            );
            open("plan", current);
          }}
        />
      )}
    </>
  );
  return { bell, dialog, card };
}
type View = (row: Expense) => void;
function WorkForm({
  work,
  model: m,
  today,
  apply,
  back,
  remove,
  create,
  view,
  busy,
}: {
  work: Work;
  model: Model;
  today: string;
  apply: (w: Work, r?: Expense) => void;
  back: () => void;
  remove: () => void;
  create: () => void;
  view: View;
  busy: boolean;
}) {
  const [w, set] = useState(work);
  const [id, pick] = useState("");
  const [erase, ask] = useState(false);
  const row = m.rows.find((r) => r.id === id);
  const existing = m.care.jobs.some((j) => j.id === w.id);
  const standard = ["basic", "gear"].includes(w.id);
  const field = (
    key: "km" | "months" | "warnKm" | "warnDays" | "manualKm",
    label: string,
    max: number,
    min = 0,
  ) => (
    <TextField
      size="small"
      type="number"
      label={label}
      slotProps={{ htmlInput: { min, max, step: 1 } }}
      value={w[key] ?? ""}
      onChange={(e) =>
        set({
          ...w,
          [key]: e.target.value === "" ? undefined : Number(e.target.value),
        })
      }
    />
  );
  const error =
    id && !row
      ? "Візит недоступний. Оберіть інший."
      : !w.name.trim()
        ? "Вкажіть назву роботи."
        : !w.km && !w.months && !row && !standard
          ? "Вкажіть інтервал у кілометрах або місяцях."
          : w.warnKm && (!w.km || w.warnKm > w.km)
            ? "Випередження у км має бути в межах інтервалу."
            : w.warnDays && !w.months
              ? "Для нагадування в днях задайте інтервал у місяцях."
              : w.manualDate && (!exact(w.manualDate) || w.manualDate > today)
                ? "Перевірте дату виконання."
                : w.manualKm != null &&
                    !w.manualDate &&
                    m.rows.some(
                      (r) => performed(r, w.id) || w.links.includes(r.id),
                    )
                  ? "Для порівняння з візитом додайте дату."
                  : "";
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!error && !busy && (!id || row))
          apply(
            {
              ...w,
              name: w.name.trim(),
              links: row ? [...new Set([...w.links, row.id])] : w.links,
              read: undefined,
              later: undefined,
            },
            row,
          );
      }}
    >
      <Stack spacing={2}>
        <div className="care-head">
          <strong>{existing ? work.name : "Нова робота"}</strong>
          <Button onClick={back}>До плану</Button>
        </div>
        {w.id === "basic" && <small>{basic}</small>}
        {!standard && (
          <TextField
            size="small"
            required
            label="Назва роботи"
            value={w.name}
            slotProps={{ htmlInput: { maxLength: 100 } }}
            onChange={(e) => set({ ...w, name: e.target.value })}
          />
        )}
        {w.source && (
          <Alert severity="info">
            <a
              href={/^https:\/\//i.test(w.source) ? w.source : undefined}
              target="_blank"
              rel="noreferrer"
            >
              Джерело
            </a>{" "}
            · {w.market} · {w.conditions}. Перевірте відповідність авто й
            підтвердьте цей рядок кнопкою збереження.
          </Alert>
        )}
        <strong>Інтервал і нагадування</strong>
        <div className="care-metrics">
          {field("km", "Інтервал, км", 9999999, 1)}
          {field("months", "Місяців", 600, 1)}
          {field("warnKm", "Попередити за, км", 9999999)}
          {field("warnDays", "За скільки днів", 3650)}
        </div>
        <strong>Останнє виконання вручну</strong>
        <div className="care-metrics">
          <TextField
            size="small"
            type="date"
            label="Дата"
            slotProps={{
              inputLabel: { shrink: true },
              htmlInput: { max: today },
            }}
            value={w.manualDate ?? ""}
            onChange={(e) =>
              set({ ...w, manualDate: e.target.value || undefined })
            }
          />
          {field("manualKm", "Пробіг, км", 9999999)}
        </div>
        <small>
          За наявності кількох джерел використовується найновіша дата.
        </small>
        {existing && (
          <>
            <strong>Зв’язати з візитом</strong>
            {w.links.map((ref) => {
              const r = m.rows.find((x) => x.id === ref);
              return (
                <div className="care-head" key={ref}>
                  {r ? (
                    <Button onClick={() => view(r)}>{summary(r)}</Button>
                  ) : (
                    <span>Візит недоступний</span>
                  )}
                  <Button
                    onClick={() =>
                      set({ ...w, links: w.links.filter((x) => x !== ref) })
                    }
                  >
                    Відв’язати
                  </Button>
                </div>
              );
            })}
            <TextField
              select
              label="Виконано під час візиту"
              size="small"
              value={id}
              slotProps={{
                select: { native: true },
                inputLabel: { shrink: true },
              }}
              onChange={(e) => pick(e.target.value)}
            >
              <option value="">Виберіть підтверджений візит</option>
              {m.rows
                .filter((r) => !w.links.includes(r.id))
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {summary(r)}
                  </option>
                ))}
            </TextField>
            {row && <Button onClick={() => view(row)}>Перевірити візит</Button>}
            <Button
              disabled={
                busy ||
                w !== work ||
                !!id ||
                JSON.stringify(work) !==
                  JSON.stringify(m.care.jobs.find((j) => j.id === work.id))
              }
              onClick={create}
              startIcon={<Plus />}
            >
              Створити візит і підтвердити роботу
            </Button>
            {(w !== work ||
              JSON.stringify(work) !==
                JSON.stringify(m.care.jobs.find((j) => j.id === work.id))) && (
              <small>Перед створенням візиту збережіть зміни в плані.</small>
            )}
          </>
        )}
        {!!error && <small>{error}</small>}
        <Button variant="contained" type="submit" disabled={busy || !!error}>
          {row ? "Підтвердити виконання і зберегти" : "Зберегти план"}
        </Button>
        {existing && !standard && (
          <Button
            color="error"
            disabled={busy}
            onClick={() => (erase ? remove() : ask(true))}
          >
            {erase
              ? "Видалити лише з плану, залишити візити"
              : "Видалити роботу"}
          </Button>
        )}
      </Stack>
    </form>
  );
}
function Recommendations({
  m,
  today,
  view,
  change,
  busy,
}: {
  m: Model;
  today: string;
  view: View;
  change: (n: Advice, r?: Expense) => void;
  busy: boolean;
}) {
  const [archived, toggle] = useState(false);
  const closed = (n: Advice) =>
    !!(
      n.ignored ||
      m.rows.some((r) => r.id === n.done) ||
      (n.until && n.until > today)
    );
  const list = m.notes.filter((n) => closed(n) === archived);
  return (
    <Stack mt={2} spacing={2}>
      <div className="care-head">
        <b>
          {archived ? "Відкладені й закриті" : "Відкриті"} · {list.length}
        </b>
        <Button onClick={() => toggle(!archived)}>
          {archived ? "До відкритих" : "Архів та відкладені"}
        </Button>
      </div>
      <small>
        Знайдено в тексті підтверджених візитів за ключовими словами. Перевірте
        зміст за джерелом. Збіги потребують вашого підтвердження.
      </small>
      {list.map((n) => {
        const from = m.rows.find((r) => r.id === n.from)!;
        const done = m.rows.find((r) => r.id === n.done);
        const choices = m.rows.filter((r) => r.date > from.date);
        return (
          <article key={n.id} className="care-work">
            <b>{n.text}</b>
            <div>
              <Button onClick={() => view(from)}>
                Джерело · {summary(from)}
              </Button>
            </div>
            {archived ? (
              <>
                <p>
                  {done
                    ? "Виконано"
                    : n.ignored
                      ? "Неактуально"
                      : "До " + date(n.until)}
                </p>
                {done && (
                  <Button onClick={() => view(done)}>{summary(done)}</Button>
                )}
                <Button
                  disabled={busy}
                  onClick={() =>
                    change({
                      ...n,
                      done: undefined,
                      ignored: false,
                      until: undefined,
                    })
                  }
                >
                  Відновити
                </Button>
              </>
            ) : (
              <>
                {candidatesFor(n, m.rows).map((r) => (
                  <div key={r.id} className="care-suggest">
                    <b>Можливе виконання</b>
                    <Button onClick={() => view(r)}>{summary(r)}</Button>
                    <div>
                      <Button
                        disabled={busy}
                        onClick={() => change({ ...n, done: r.id }, r)}
                      >
                        Підтвердити збіг
                      </Button>
                      <Button
                        disabled={busy}
                        onClick={() =>
                          change({
                            ...n,
                            rejected: [...(n.rejected ?? []), r.id],
                          })
                        }
                      >
                        Відхилити
                      </Button>
                    </div>
                  </div>
                ))}
                <details>
                  <summary>Змінити або пов’язати з візитом</summary>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const form = new FormData(e.currentTarget),
                        text = String(form.get("advice")).trim(),
                        r = choices.find((x) => x.id === form.get("visit"));
                      if (text) change({ ...n, text, done: r?.id }, r);
                    }}
                  >
                    <Stack spacing={2} mt={2}>
                      <TextField
                        label="Рекомендація"
                        multiline
                        name="advice"
                        required
                        defaultValue={n.text}
                      />
                      <TextField
                        select
                        name="visit"
                        label="Пізніший візит"
                        defaultValue=""
                        slotProps={{
                          select: { native: true },
                          inputLabel: { shrink: true },
                        }}
                      >
                        <option value="">Залишити відкритою</option>
                        {choices.map((r) => (
                          <option key={r.id} value={r.id}>
                            {summary(r)}
                          </option>
                        ))}
                      </TextField>
                      <Button type="submit" variant="outlined" disabled={busy}>
                        Підтвердити зміни
                      </Button>
                    </Stack>
                  </form>
                </details>
                <div className="care-row">
                  <Button
                    disabled={busy}
                    onClick={() => change({ ...n, until: plusDays(today, 30) })}
                  >
                    Відкласти на 30 днів
                  </Button>
                  <Button
                    disabled={busy}
                    onClick={() => change({ ...n, ignored: true })}
                  >
                    Неактуально
                  </Button>
                </div>
              </>
            )}
          </article>
        );
      })}
    </Stack>
  );
}
function Condition({
  m,
  view,
  refresh,
  busy,
  openNotes,
}: {
  m: Model;
  view: View;
  refresh: () => void;
  busy: boolean;
  openNotes: () => void;
}) {
  const report = m.care.report;
  const versions = new Map(report?.versions);
  const changed = m.rows.filter(
    (r) => versions.has(r.id) && versions.get(r.id) !== r.version,
  ).length;
  const removed = [...versions.keys()].filter(
    (id) => !m.rows.some((r) => r.id === id),
  ).length;
  const newCount = m.rows.filter((r) => !versions.has(r.id)).length;
  const current = reportFor(m.rows, m.care, "");
  const stale =
    report &&
    (changed ||
      removed ||
      newCount ||
      JSON.stringify(current.open) !== JSON.stringify(report.open) ||
      JSON.stringify(current.findings) !== JSON.stringify(report.findings));
  return (
    <Stack spacing={2} mt={2}>
      <small>
        Огляд відображає підтверджені роботи з журналу. Технічний стан і
        безпечність авто може визначити фахівець на огляді.
      </small>
      {report && (
        <>
          <b>Сформовано {new Date(report.at).toLocaleString("uk-UA")}</b>
          <small>
            Нові візити · {newCount} · Змінено · {changed} · Недоступні ·{" "}
            {removed}
          </small>
        </>
      )}
      {!!stale && (
        <Alert severity="info">Журнал або план змінився. Оновіть огляд.</Alert>
      )}
      <Button variant="contained" disabled={busy} onClick={refresh}>
        {report ? "Оновити огляд" : "Сформувати огляд"}
      </Button>
      {report && (
        <>
          {report.findings.map(([title, id]) => {
            const r = m.rows.find((x) => x.id === id);
            return (
              <div className="care-head" key={title}>
                <strong>{title}</strong>
                {r && versions.get(r.id) === r.version ? (
                  <Button onClick={() => view(r)}>{summary(r)}</Button>
                ) : (
                  <small>
                    {id ? "Джерело змінилося" : "Немає підтвердження"}
                  </small>
                )}
              </div>
            );
          })}
          <Button onClick={openNotes}>
            Відкриті рекомендації · {report.open.length}
          </Button>
          {report.open.map((id) => {
            const n = m.notes.find((x) => x.id === id),
              r = m.rows.find((x) => x.id === n?.from);
            return n && r ? (
              <div key={id}>
                {n.text}
                <Button onClick={() => view(r)}>{summary(r)}</Button>
              </div>
            ) : null;
          })}
        </>
      )}
    </Stack>
  );
}
