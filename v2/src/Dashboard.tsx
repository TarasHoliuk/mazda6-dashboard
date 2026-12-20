import Photos from "./Photos";
import { DocumentManager } from "./DocumentPhotos";
import { JournalRows } from "./JournalRows";
import type { Journal } from "./journal";
import { driving, stationColor, stationName } from "./fuel";
import { inRange, spendingBreakdown, unique } from "./breakdown";
import CalendarField from "./CalendarField";
import { Fragment, useState, useEffect, useRef } from "react";
import {
  Button,
  Chip,
  useMediaQuery,
  Snackbar,
  MenuItem,
  Paper,
  TextField,
} from "@mui/material";
import { BarChart } from "@mui/x-charts/BarChart";
import { PieChart } from "@mui/x-charts/PieChart";
import { LineChart } from "@mui/x-charts/LineChart";
import type { Expense, Vehicle, Visit } from "./types";
import { RecordDialog, RowActions, type Action } from "./RecordActions";
import EventEditor from "./EventEditor";
const format = (x: number | null | undefined) =>
  x == null
    ? "—"
    : x.toLocaleString("uk-UA", {
        maximumFractionDigits: 2,
        minimumFractionDigits: 2,
      });
const paid = (x: Expense) =>
  x.status === "Підтверджено" || /^За оцінкою\s/.test(x.status);
const fuel = (x: Expense) => x.category === "Пальне" && (x.liters ?? 0) > 0;
const station = (x: Expense) =>
  stationName(
    x.station ||
      (
        [x.title, ...x.tags, x.note]
          .join(" ")
          .match(/OKKO|ОККО|UKRNAFTA|УКРНАФТА/i)?.[0] || "Не вказано"
      )
        .toUpperCase()
        .replace("ОККО", "OKKO")
        .replace("УКРНАФТА", "UKRNAFTA"),
  );
// Keep ISO keys for chronological sorting. Format calendar dates in UTC
// so a device's time zone cannot shift a payment to the previous day.
const monthName = new Intl.DateTimeFormat("uk-UA", {
  month: "short",
  timeZone: "UTC",
});
function tooltipDate(value: string) {
  if (!/^\d{4}-\d{2}(-\d{2})?$/.test(value)) return value;
  const day = value.length === 10;
  return new Intl.DateTimeFormat("uk-UA", {
    timeZone: "UTC",
    day: day ? "numeric" : undefined,
    month: "long",
    year: "numeric",
  }).format(new Date(day ? value : value + "-01"));
}
function displayDate(value: string) {
  const match = /^(\d{4})-(0[1-9]|1[0-2])(?:-(\d{2}))?$/.exec(value);
  if (!match) return value || "—";
  const [, year, month, day] = match;
  const stamp = new Date(Date.UTC(Number(year), Number(month) - 1, 1));
  const name = monthName.format(stamp).replace(/\.$/, "");
  return day ? `${Number(day)} ${name} ${year}` : `${year} ${name}`;
}

function group(rows: Expense[], by: (r: Expense) => string, price = false) {
  return unique(rows.map(by)).map((label) => {
    const points = rows.filter((r) => by(r) === label);
    const total = points.reduce((s, r) => s + (r.paid ?? 0), 0);
    return {
      label,
      value: price
        ? total / points.reduce((s, r) => s + (r.liters ?? 0), 0)
        : total,
    };
  });
}
function Choice({
  title,
  value,
  options,
  change,
}: {
  title: string;
  value: string;
  options: string[];
  change: (s: string) => void;
}) {
  return (
    <TextField
      select
      label={title}
      value={value}
      onChange={(e) => change(e.target.value)}
      size="small"
      slotProps={{
        select: { displayEmpty: true },
        inputLabel: { shrink: true },
      }}
    >
      <MenuItem value="">Усі</MenuItem>
      {value && !options.includes(value) && (
        <MenuItem value={value}>{value}</MenuItem>
      )}
      {options.map((o) => (
        <MenuItem key={o} value={o}>
          {o}
        </MenuItem>
      ))}
    </TextField>
  );
}
function Bars({
  points,
  label,
}: {
  points: { label: string; value: number }[];
  label: string;
}) {
  const reduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  return points.length ? (
    <>
      <BarChart
        hideLegend
        height={250}
        skipAnimation={reduced}
        grid={{ horizontal: true }}
        borderRadius={4}
        xAxis={[
          {
            height: 42,
            scaleType: "band",
            data: points.map((p) => p.label),
            colorMap: {
              type: "ordinal",
              colors: points.map((p) => stationColor(p.label)),
              values: points.map((p) => p.label),
            },
          },
        ]}
        series={[
          {
            label,
            data: points.map((p) => p.value),
            valueFormatter: (v) => format(v) + " ₴/л",
          },
        ]}
      />
      <div className="station-key">
        {points.map((p) => (
          <span key={p.label}>
            <i style={{ background: stationColor(p.label) }} />
            {p.label}
          </span>
        ))}
      </div>
    </>
  ) : (
    <p>Немає даних</p>
  );
}
function PartList({ parts }: { parts: Visit["parts"] }) {
  return (
    <ul>
      {parts.map((p, i) => (
        <li key={i}>
          {p.name}
          {p.quantity != null &&
            " · " + p.quantity.toLocaleString("uk-UA") + " " + p.unit}
          {p.unit_price_uah != null && " × " + format(p.unit_price_uah) + " ₴"}
          {p.amount_uah != null && " · " + format(p.amount_uah) + " ₴"}
        </li>
      ))}
    </ul>
  );
}
function Details({ v }: { v: Visit }) {
  return (
    <details>
      <summary>Деталі візиту</summary>
      <p>
        {v.description}
        {v.odometer_km != null &&
          " · " + v.odometer_km.toLocaleString("uk-UA") + " км"}
      </p>
      <h4>Виконані роботи</h4>
      {v.labor.length ? (
        <ul>
          {v.labor.map((x, i) => (
            <li key={i}>
              {x.name} · {format(x.amount_uah)} ₴
            </li>
          ))}
        </ul>
      ) : (
        <p>Роботи не деталізовано</p>
      )}
      <h4>Запчастини та матеріали</h4>
      {v.parts.length ? (
        <PartList parts={v.parts} />
      ) : (
        <p>Списку запчастин немає</p>
      )}
    </details>
  );
}
type Cell = string | number | null;
type Filter = {
  title: string;
  values: (r: Expense) => string[];
  defaultValue?: string;
};
interface Props {
  journal: Journal | null;
  revision: number;
  refresh: () => void;
  fleet: Vehicle[];
  tab: number;
  addRequest: number;
  onWrite: (event: Expense) => Promise<void>;
  onDelete: (event: Expense) => Promise<void>;
}
export default function Dashboard({
  journal,
  revision,
  refresh,
  fleet,
  tab,
  addRequest,
  onWrite,
  onDelete,
}: Props) {
  const [target, setTarget] = useState("");
  const [hidden, setHidden] = useState([false, false]);
  const [showMileage, setMileage] = useState(false);
  const mileage = tab === 1 && showMileage;
  const lastAdd = useRef(addRequest);
  const [dialog, setDialog] = useState<
    { action: Action; item: Expense } | { action: "new" } | null
  >(null);
  const [notice, setNotice] = useState("");
  const editing =
    dialog && dialog.action !== "new" ? dialog.item.vehicleId : target;
  const car = fleet.find((v) => v.vehicle_id === editing) ?? fleet[0];
  const close = () => setDialog(null);
  useEffect(() => {
    if (lastAdd.current !== addRequest) {
      lastAdd.current = addRequest;
      setDialog({ action: "new" });
    }
  }, [addRequest]);
  async function save(item: Expense) {
    await onWrite({ ...item, vehicleId: car.vehicle_id });
    setNotice(item.version ? "Зміни збережено" : "Запис додано");
  }
  async function remove(item: Expense) {
    await onDelete(item);
    setNotice("Запис видалено");
  }

  const items = fleet
    .flatMap((v) => {
      const visits = new Map(v.ledger.services.map((s) => [s.expense_id, s]));
      return v.ledger.items.map((r) => ({
        ...r,
        vehicleId: v.vehicle_id,
        visit: r.visit ?? visits.get(r.id),
      }));
    })
    .filter((r) => paid(r) || r.status === "На звірку")
    .map((r) => (paid(r) ? { ...r, status: "Підтверджено" } : r));
  const reduced = useMediaQuery("(prefers-reduced-motion: reduce)");

  const [selections, setSelections] = useState<Record<string, string>[]>([
    {},
    {},
    {},
  ]);
  const [sort, order] = useState([0, -1]);

  useEffect(() => {
    order([0, -1]);
  }, [tab]);
  if (tab < 0) return null;

  function workType(r: Expense) {
    if (/рекоменд|планується/i.test(r.status)) return "Рекомендація";
    return r.kind === "parts" || (!r.kind && r.tags.includes("Запчастини"))
      ? "Придбання запчастин"
      : "Візит на СТО";
  }
  const fills = items.filter((r) => paid(r) && fuel(r));
  const serviceItems = items.filter(
    (r) =>
      r.kind === "parts" ||
      r.kind === "visit" ||
      r.category === "СТО" ||
      !!r.visit,
  );
  const datasets = [
    items.filter((r) => r.kind !== "mileage"),
    fills,
    serviceItems,
  ];
  const tags: Filter = { title: "Тег", values: (r) => r.tags };
  const filters: Filter[][] = [
    [
      { title: "Категорія", values: (r) => [r.category] },
      tags,
      { title: "Джерело платежу", values: (r) => [r.source || "Не вказано"] },
      {
        title: "Статус",
        defaultValue: "Підтверджено",
        values: (r) => [r.status],
      },
    ],
    [{ title: "АЗС", values: (r) => [station(r)] }],
    [
      { title: "Тип запису", values: (r) => [workType(r)] },
      tags,
      {
        title: "Сервіс",
        values: (r) => [r.visit?.service || "Не вказано"],
      },
    ],
  ];
  const active = selections[tab];
  function update(next: Record<string, string>) {
    setSelections((previous) =>
      previous.map((entry, i) => (i === tab ? next : entry)),
    );
  }
  const controls = filters[tab].map((filter) => ({
    ...filter,
    value: active[filter.title] ?? filter.defaultValue ?? "",
  }));
  const bounds = ["Від", "До"].map((title) => ({
    title,
    value: active[title] || "",
    defaultValue: "",
  }));
  const chips = [...bounds, ...controls].filter(
    (f) => f.value !== (f.defaultValue ?? ""),
  );
  const rows = datasets[tab].filter(
    (r) =>
      inRange(r.date, active["Від"], active["До"]) &&
      controls.every((f) => !f.value || f.values(r).includes(f.value)),
  );
  const total = rows.reduce((s, r) => s + (r.paid ?? 0), 0),
    liters = rows.reduce((s, r) => s + (r.liters ?? 0), 0);
  const byTag = !!active["Категорія"];
  const { months, monthly, categories, cats } = spendingBreakdown(rows, byTag);
  // Keep multiple fills on the same day separate so each price has its own station.
  const prices =
    tab === 1
      ? rows
          .filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.date) && r.paid != null)
          .sort((a, b) => a.date.localeCompare(b.date))
          .map((r) => ({
            day: r.date,
            station: station(r),
            value: r.paid! / r.liters!,
          }))
      : [];
  const trips = fleet.map((v) =>
    driving(v.ledger.items, v.ledger.drive[0], active["Від"], active["До"]),
  );
  const measured = trips.filter((t) => t.km != null);
  const km = measured.reduce((n, t) => n + t.km!, 0);
  const trip =
    fleet.length === 1
      ? trips[0]
      : {
          ...trips[0],
          km: km || null,
          rate:
            km && measured.every((t) => t.rate != null)
              ? measured.reduce((sum, t) => sum + t.rate! * t.km!, 0) / km
              : null,
        };
  const metrics =
    tab === 1
      ? [
          ["Заправок", rows.length],
          ["Відстань, км", trip.km?.toLocaleString("uk-UA") ?? "—"],
          ["Витрата, л/100 км", format(trip.rate)],
          ["Обсяг, л", format(liters)],
          ["Сплачено, ₴", format(total)],
          ["Середня, ₴/л", format(liters ? total / liters : null)],
        ]
      : [
          ["Записів", rows.length],
          ["Сума вибірки, ₴", format(total)],
        ];
  const headers = mileage
    ? ["Дата", "Пробіг, км"]
    : tab === 1
      ? ["Дата", "АЗС", "Сплачено, ₴", "Обсяг, л", "Ціна нетто, ₴/л"]
      : tab === 2
        ? ["Дата", "Запис", "Тип", "Роботи, ₴", "Запчастини, ₴", "Разом, ₴"]
        : [
            "Дата",
            "Позиція",
            "Категорія",
            "Теги",
            "Джерело платежу",
            "Статус",
            "Сума, ₴",
          ];
  const tableRows = mileage
    ? items.filter(
        (r) =>
          r.kind === "mileage" && inRange(r.date, active["Від"], active["До"]),
      )
    : rows;
  const mapped = tableRows.map((r) => {
    const v = r.visit;
    const kind = workType(r);
    const cells: Cell[] = mileage
      ? [r.date, r.odometer_km]
      : tab === 1
        ? [
            r.date,
            station(r),
            r.paid,
            r.liters,
            r.paid == null ? null : r.paid / r.liters!,
          ]
        : tab === 2
          ? [
              r.date,
              v?.service || r.title,
              kind,
              v?.labor_total_uah ?? null,
              v?.parts_total_uah ?? (r.kind === "parts" ? r.paid : null),
              v?.total_uah ?? r.paid,
            ]
          : [
              r.date,
              r.title,
              r.category,
              r.tags.join(" · "),
              r.source,
              r.status,
              r.paid,
            ];
    return { r, v, cells };
  });
  mapped.sort((a, b) => {
    const x = a.cells[sort[0]],
      y = b.cells[sort[0]];
    if (x == null || x === "") return y == null || y === "" ? 0 : 1;
    if (y == null || y === "") return -1;
    return (
      sort[1] *
      (typeof x === "number" && typeof y === "number"
        ? x - y
        : String(x).localeCompare(String(y), "uk", { numeric: true }))
    );
  });
  return (
    <>
      <div className="vehicle">
        <h2>{["Витрати", "Пальне", "ТО"][tab]}</h2>
        {tab < 2 && (
          <Button
            aria-expanded={!hidden[tab]}
            onClick={() =>
              setHidden((old) => old.map((v, i) => (tab === i ? !v : v)))
            }
          >
            {hidden[tab] ? "Показати графіки" : "Сховати графіки"}
          </Button>
        )}
      </div>
      <section key={tab} className={`panel panel-${tab}`}>
        <div className="filters">
          {bounds.map(({ title, value }, index) => (
            <CalendarField
              key={title}
              label={title}
              value={value}
              min={index ? active["Від"] : undefined}
              max={index ? undefined : active["До"]}
              change={(date) => update({ ...active, [title]: date })}
            />
          ))}
          {controls.map((f) => (
            <Choice
              key={f.title}
              title={f.title}
              value={f.value}
              change={(value) => update({ ...active, [f.title]: value })}
              options={unique(datasets[tab].flatMap(f.values).filter(Boolean))}
            />
          ))}
        </div>
        {chips.length > 0 && (
          <div>
            {chips.map((f) => (
              <Chip
                key={f.title}
                label={
                  f.title +
                  " · " +
                  (bounds.some((b) => b.title === f.title)
                    ? displayDate(f.value)
                    : f.value || "Усі")
                }
                onDelete={() =>
                  update({ ...active, [f.title]: f.defaultValue ?? "" })
                }
              />
            ))}
            <Button onClick={() => update({})}>Скинути фільтри</Button>
          </div>
        )}
        <div className="metrics">
          {metrics.map(([k, v]) => (
            <Paper className="card" key={k}>
              <small>{k}</small>
              <div className="metric" key={v}>
                {v}
              </div>
            </Paper>
          ))}
        </div>
        {tab === 1 && (
          <p className="driving-note">
            {trip.km == null ? (
              "Для розрахунку потрібні два показники пробігу зі зростанням на різні дати за вибраний період."
            ) : (
              <>
                {fleet.length > 1 ? (
                  "Відстань за даними авто з відомим пробігом (" +
                  measured.length +
                  " з " +
                  fleet.length +
                  ")."
                ) : trip.fallback ? (
                  "Відстань за весь час володіння вказана вручну."
                ) : (
                  <>
                    За одометром від {displayDate(trip.start!)} до{" "}
                    {displayDate(trip.end!)}.
                  </>
                )}{" "}
                {trip.rate == null
                  ? "Немає заправок для оцінки."
                  : "Оцінка за придбаними літрами на всіх АЗС."}
              </>
            )}
          </p>
        )}
        {tab < 2 && !hidden[tab] && (
          <div className="charts">
            <Paper className="card">
              <h3>
                {tab
                  ? "Ціна за датою"
                  : byTag
                    ? "Витрати за місяцями й тегами"
                    : "Витрати за місяцями"}
              </h3>
              {tab ? (
                prices.length ? (
                  <LineChart
                    skipAnimation={reduced}
                    grid={{ horizontal: true }}
                    height={250}
                    xAxis={[
                      {
                        height: 42,
                        scaleType: "point",
                        data: prices.map((_, index) => index),
                        valueFormatter: (index: number, ctx) =>
                          (ctx.location === "tooltip"
                            ? tooltipDate
                            : displayDate)(prices[index]?.day ?? ""),
                      },
                    ]}
                    series={[
                      {
                        label: "₴/л",
                        data: prices.map((p) => p.value),
                        valueFormatter: (value, { dataIndex }) =>
                          `${prices[dataIndex].station} · ${format(value)}`,
                        color: "#4468c5",
                      },
                    ]}
                  />
                ) : (
                  <p>Немає датованих заправок</p>
                )
              ) : categories.length ? (
                <BarChart
                  height={285}
                  skipAnimation={reduced}
                  grid={{ horizontal: true }}
                  hideLegend
                  borderRadius={4}
                  yAxis={[
                    {
                      valueFormatter: (n: number) => n.toLocaleString("uk-UA"),
                      width: 62,
                    },
                  ]}
                  xAxis={[
                    {
                      height: 42,
                      scaleType: "band",
                      data: months,
                      valueFormatter: (v, ctx) =>
                        ctx.location === "tooltip"
                          ? tooltipDate(v)
                          : displayDate(v),
                    },
                  ]}
                  series={cats.map(({ label, color }) => ({
                    color,
                    label,
                    stack: "expenses",
                    valueFormatter: (value) =>
                      value ? format(value) + " ₴" : null,
                    data: months.map(
                      (month) => (monthly.get(month)?.get(label) ?? 0) / 100,
                    ),
                  }))}
                />
              ) : (
                <p>Немає даних</p>
              )}
            </Paper>
            <Paper className="card">
              <h3>
                {tab
                  ? "Середня ціна за АЗС"
                  : byTag
                    ? "Витрати за тегами"
                    : "Структура витрат"}
              </h3>
              {byTag && rows.some((r) => r.tags.length > 1) && (
                <small>
                  Суму кожної витрати поділено порівну між її тегами.
                </small>
              )}
              {tab ? (
                <Bars points={group(rows, station, true)} label="₴/л" />
              ) : cats.length > 0 ? (
                <PieChart
                  hideLegend
                  skipAnimation={reduced}
                  height={194}
                  series={[
                    {
                      innerRadius: 61,
                      paddingAngle: 2,
                      cornerRadius: 4,
                      highlightScope: { fade: "global", highlight: "item" },
                      valueFormatter: (item) => format(item.value) + " ₴",
                      data: cats
                        .filter((x) => x.value > 0)
                        .map((x, id) => ({
                          ...x,
                          id,
                        })),
                    },
                  ]}
                />
              ) : (
                <p>Немає даних</p>
              )}
              {tab === 0 && (
                <div className="legend">
                  {cats
                    .filter((x) => x.value > 0)
                    .map((x) => (
                      <div key={x.label}>
                        <span>
                          <i
                            style={{
                              background: x.color,
                            }}
                          />
                          {x.label}
                        </span>
                        <b>{format(x.value)} ₴</b>
                      </div>
                    ))}
                </div>
              )}
            </Paper>
          </div>
        )}
        {tab === 1 ? (
          <div className="history-switch">
            {["Історія заправок", "Пробіг"].map((label, i) => (
              <Button
                key={label}
                aria-pressed={mileage === !!i}
                onClick={() => {
                  setMileage(!!i);
                  order([0, -1]);
                }}
              >
                {label}
              </Button>
            ))}
          </div>
        ) : (
          <h3>{tab === 0 ? "Операції" : "Історія обслуговування"}</h3>
        )}
        <div className="mobile-sort">
          <label>
            Сортувати за{" "}
            <select
              value={sort[0]}
              onChange={(event) => order([Number(event.target.value), sort[1]])}
            >
              {headers.map((h, i) => (
                <option key={h} value={i}>
                  {h}
                </option>
              ))}
            </select>
          </label>
          <Button onClick={() => order([sort[0], -sort[1]])}>
            {sort[1] === 1 ? "За зростанням ↑" : "За спаданням ↓"}
          </Button>
        </div>
        <Paper
          key={JSON.stringify([tab, mileage, active, sort])}
          className="scroll"
          tabIndex={0}
          role="region"
          aria-label="Журнал записів"
        >
          <table>
            <thead>
              <tr>
                {headers.map((h, i) => (
                  <th
                    key={h}
                    scope="col"
                    aria-sort={
                      sort[0] === i
                        ? sort[1] === 1
                          ? "ascending"
                          : "descending"
                        : undefined
                    }
                  >
                    {
                      <button
                        onClick={() => order([i, sort[0] === i ? -sort[1] : 1])}
                      >
                        {h}
                        {sort[0] === i ? (sort[1] === 1 ? " ↑" : " ↓") : ""}
                      </button>
                    }
                  </th>
                ))}
                {["Коментар і фото", "Редагувати", "Видалити"].map((label) => (
                  <th
                    className="action-cell"
                    key={label}
                    scope="col"
                    aria-label={label}
                  />
                ))}
              </tr>
            </thead>
            <JournalRows
              revision={revision}
              journal={journal}
              vehicle={fleet[0].vehicle_id}
              rows={mapped}
              titleSort={sort[0] === 1 && tab !== 1 ? sort[1] : 0}
              tab={tab}
              columns={headers.length + 3}
              refresh={refresh}
            >
              {(r, cells) => {
                const v = r.visit;
                return (
                  <Fragment key={JSON.stringify([r.vehicleId, r.id])}>
                    <tr>
                      {cells.map((value, i) => (
                        <td key={i} data-label={headers[i]}>
                          {i === 0
                            ? displayDate(r.date)
                            : mileage && typeof value === "number"
                              ? value.toLocaleString("uk-UA")
                              : typeof value === "number"
                                ? format(value)
                                : value || "—"}
                          {i === 0 && fleet.length > 1 && (
                            <small className="car-label">
                              {
                                fleet.find((v) => v.vehicle_id === r.vehicleId)
                                  ?.vehicle_name
                              }
                            </small>
                          )}
                          {i === 1 &&
                            (v ? (
                              <Details v={v} />
                            ) : r.parts?.length ? (
                              <details>
                                <summary>Детальніше</summary>
                                <PartList parts={r.parts} />
                              </details>
                            ) : null)}
                        </td>
                      ))}

                      <RowActions
                        item={r}
                        onAction={(action) =>
                          setDialog({
                            action,
                            item: { ...r, visit: v ?? null },
                          })
                        }
                      />
                    </tr>
                  </Fragment>
                );
              }}
            </JournalRows>
          </table>
          {!tableRows.length && (
            <p className="empty">За цими фільтрами записів немає.</p>
          )}
        </Paper>
      </section>
      {dialog &&
        (dialog.action === "new" || dialog.action === "edit" ? (
          <EventEditor
            car={car}
            vehiclePicker={
              dialog.action === "new" && fleet.length > 1 ? (
                <TextField
                  select
                  size="small"
                  label="Автомобіль"
                  value={car.vehicle_id}
                  onChange={(e) => setTarget(e.target.value)}
                >
                  {fleet.map((c) => (
                    <MenuItem key={c.vehicle_id} value={c.vehicle_id}>
                      {c.vehicle_name} {c.plate}
                    </MenuItem>
                  ))}
                </TextField>
              ) : undefined
            }
            attachments={
              dialog.action === "edit" &&
              journal && (
                <DocumentManager
                  key={dialog.item.id}
                  car={car.vehicle_id}
                  item={dialog.item.id}
                  count={dialog.item.photoCount}
                  journal={journal}
                  refresh={refresh}
                />
              )
            }
            initial={dialog.action === "new" ? undefined : dialog.item}
            onSave={save}
            onClose={close}
          />
        ) : (
          <RecordDialog
            photos={
              journal &&
              dialog.action === "comment" &&
              dialog.item.photoCount !== 0 ? (
                <Photos
                  auto
                  key={dialog.item.id}
                  load={() => journal.photos(car.vehicle_id, dialog.item.id)}
                />
              ) : undefined
            }
            item={dialog.item}
            remove={dialog.action === "delete"}
            close={close}
            onDelete={remove}
          />
        ))}
      <Snackbar
        open={!!notice}
        message={notice}
        autoHideDuration={3000}
        onClose={() => setNotice("")}
      />
    </>
  );
}
