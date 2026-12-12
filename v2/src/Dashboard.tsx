import { Fragment, useState, useEffect, useRef } from "react";
import {
  Button,
  Chip,
  useMediaQuery,
  Snackbar,
  MenuItem,
  Paper,
  Tab,
  Tabs,
  TextField,
} from "@mui/material";
import { BarChart } from "@mui/x-charts/BarChart";
import { PieChart } from "@mui/x-charts/PieChart";
import { LineChart } from "@mui/x-charts/LineChart";
import type { Expense, Vehicle, Visit } from "./types";
import { RecordDialog, RowActions, type Action } from "./RecordActions";
import EventEditor from "./EventEditor";
const colors = [
  "#158264",
  "#4468c5",
  "#e1a332",
  "#b45c45",
  "#895cb9",
  "#2987a2",
  "#bf628e",
  "#667680",
  "#94a339",
  "#8c6c57",
];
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
  x.station ||
  (
    [x.title, ...x.tags, x.note]
      .join(" ")
      .match(/OKKO|ОККО|UKRNAFTA|УКРНАФТА/i)?.[0] || "Не вказано"
  )
    .toUpperCase()
    .replace("ОККО", "OKKO")
    .replace("УКРНАФТА", "UKRNAFTA");
const unique = (values: string[]) =>
  [...new Set(values)].sort((a, b) => a.localeCompare(b, "uk"));
// Keep ISO keys for chronological sorting. Format calendar dates in UTC
// so a device's time zone cannot shift a payment to the previous day.
const monthName = new Intl.DateTimeFormat("uk-UA", {
  month: "short",
  timeZone: "UTC",
});
function displayDate(value: string) {
  const match = /^(\d{4})-(0[1-9]|1[0-2])(?:-(\d{2}))?$/.exec(value);
  if (!match) return value || "—";
  const [, year, month, day] = match;
  const stamp = new Date(Date.UTC(Number(year), Number(month) - 1, 1));
  const name = monthName.format(stamp).replace(/\.$/, "");
  return day ? `${Number(day)} ${name} ${year}` : `${year} ${name}`;
}

const period = (x: Expense) =>
  /^\d{4}-\d{2}/.test(x.date) ? x.date.slice(0, 7) : "Без точного місяця";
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
      {options.map((o) => (
        <MenuItem key={o} value={o}>
          {title === monthFilter.title ? displayDate(o) : o}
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
    <BarChart
      height={250}
      skipAnimation={reduced}
      grid={{ horizontal: true }}
      borderRadius={4}
      xAxis={[{ height: 42, scaleType: "band", data: points.map((p) => p.label) }]}
      series={[{ label, data: points.map((p) => p.value), color: colors[0] }]}
    />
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
const monthFilter: Filter = { title: "Місяць", values: (r) => [period(r)] };
interface Props {
  car: Vehicle;
  addRequest: number;
  onWrite: (event: Expense) => Promise<void>;
  onDelete: (event: Expense) => Promise<void>;
}
export default function Dashboard({
  car,
  addRequest,
  onWrite,
  onDelete,
}: Props) {
  const lastAdd = useRef(addRequest);
  const [dialog, setDialog] = useState<
    { action: Action; item: Expense } | { action: "new" } | null
  >(null);
  const [notice, setNotice] = useState("");
  const close = () => setDialog(null);
  useEffect(() => {
    if (lastAdd.current !== addRequest) {
      lastAdd.current = addRequest;
      setDialog({ action: "new" });
    }
  }, [addRequest]);
  async function save(item: Expense) {
    await onWrite(item);
    setNotice(item.version ? "Зміни збережено" : "Запис додано");
    if (!item.version) {
      const destination =
        (tab === 1 && item.kind !== "fuel") ||
        (tab === 2 && !["visit", "parts", "service"].includes(item.kind))
          ? 0
          : tab;
      setTab(destination);
      order([0, -1]);
      setSelections((prev) => prev.map((s, i) => (i === destination ? {} : s)));
    }
  }
  async function remove(item: Expense) {
    await onDelete(item);
    setNotice("Запис видалено");
  }

  const { services, drive } = car.ledger;
  const items = car.ledger.items
    .filter((r) => paid(r) || r.status === "На звірку")
    .map((r) => (paid(r) ? { ...r, status: "Підтверджено" } : r));
  const reduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const [tab, setTab] = useState(0);
  const [selections, setSelections] = useState<Record<string, string>[]>([
    {},
    {},
    {},
  ]);
  const [sort, order] = useState([0, -1]);

  const visits = new Map(services.map((v) => [v.expense_id, v]));
  function workType(r: Expense) {
    if (/рекоменд|планується/i.test(r.status)) return "Рекомендація";
    if (visits.has(r.id)) return "Візит";
    return r.kind === "parts" || (!r.kind && r.tags.includes("Запчастини"))
      ? "Придбання запчастин"
      : "Запис СТО";
  }
  const fills = items.filter((r) => paid(r) && fuel(r));
  const serviceItems = items.filter(
    (r) =>
      r.kind === "parts" ||
      r.kind === "service" ||
      r.category === "СТО" ||
      visits.has(r.id),
  );
  const datasets = [items, fills, serviceItems];
  const tags: Filter = { title: "Тег", values: (r) => r.tags };
  const filters: Filter[][] = [
    [
      monthFilter,
      { title: "Категорія", values: (r) => [r.category] },
      tags,
      { title: "Джерело платежу", values: (r) => [r.source || "Не вказано"] },
      {
        title: "Статус",
        defaultValue: "Підтверджено",
        values: (r) => [r.status],
      },
    ],
    [monthFilter, { title: "АЗС", values: (r) => [station(r)] }],
    [
      monthFilter,
      { title: "Тип запису", values: (r) => [workType(r)] },
      tags,
      {
        title: "Сервіс",
        values: (r) => [visits.get(r.id)?.service || "Не вказано"],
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
  const rows = datasets[tab].filter((r) =>
    controls.every((f) => !f.value || f.values(r).includes(f.value)),
  );
  const total = rows.reduce((s, r) => s + (r.paid ?? 0), 0),
    liters = rows.reduce((s, r) => s + (r.liters ?? 0), 0);
  const months = unique(rows.map(period));
  const category = (r: Expense) => r.category || "Без категорії";
  const categories = unique(rows.map(category));
  const byTag = !!active["Категорія"];
  const slices = new Map<string, number>();
  for (const row of rows) {
    const labels = byTag
      ? row.tags.length
        ? unique(row.tags)
        : ["Без тегів"]
      : [category(row)];
    const cents = Math.round((row.paid ?? 0) * 100);
    const share = Math.floor(cents / labels.length);
    labels.forEach((label, index) =>
      slices.set(
        label,
        (slices.get(label) ?? 0) +
          share +
          Number(index < cents - share * labels.length),
      ),
    );
  }
  const cats = unique([...slices.keys()]).map((label) => ({
    label,
    value: slices.get(label)! / 100,
  }));
  // Keep multiple fills on the same day separate so each price has its own station.
  const prices =
    tab === 1
      ? rows
          .filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.date) && r.paid != null)
          .sort((a, b) => a.date.localeCompare(b.date))
          .map((r) => ({
            day: displayDate(r.date),
            station: station(r),
            value: r.paid! / r.liters!,
          }))
      : [];
  const whole = fills.reduce((s, r) => s + (r.liters ?? 0), 0);
  const [km] = drive;
  const metrics =
    tab === 1
      ? [
          ["Заправок", rows.length],
          ["Обсяг, л", format(liters)],
          ["Сплачено, ₴", format(total)],
          ["Середня, ₴/л", format(liters ? total / liters : null)],
        ]
      : [
          ["Записів", rows.length],
          ["Сума вибірки, ₴", format(total)],
        ];
  const headers =
    tab === 1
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
  const mapped = rows.map((r) => {
    const v = visits.get(r.id);
    const kind = workType(r);
    const cells: Cell[] =
      tab === 1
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
        <h2>{car.vehicle_name}</h2>
        <Tabs
          value={tab}
          onChange={(_, n) => {
            setTab(n);
            order([0, -1]);
          }}
          variant="scrollable"
          aria-label="Розділи журналу"
        >
          {["Витрати", "Пальне", "ТО"].map((t) => (
            <Tab label={t} key={t} />
          ))}
        </Tabs>
      </div>
      <section key={tab} className={`panel panel-${tab}`}>
        <div className="filters">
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
        {controls.some((f) => f.value !== (f.defaultValue ?? "")) && (
          <div>
            {controls
              .filter((f) => f.value !== (f.defaultValue ?? ""))
              .map((f) => (
                <Chip
                  key={f.title}
                  label={
                    f.title +
                    " · " +
                    (f.title === monthFilter.title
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
        {tab < 2 && (
          <div className="charts">
            <Paper className="card">
              <h3>{tab ? "Ціна за датою" : "Витрати за місяцями"}</h3>
              {tab ? (
                prices.length ? (
                  <LineChart
                    skipAnimation={reduced}
                    grid={{ horizontal: true }}
                    height={250}
                    xAxis={[
                      {
                        height: 42, scaleType: "point",
                        data: prices.map((_, index) => index),
                        valueFormatter: (index: number) =>
                          prices[index]?.day ?? "",
                      },
                    ]}
                    series={[
                      {
                        label: "₴/л",
                        data: prices.map((p) => p.value),
                        valueFormatter: (value, { dataIndex }) =>
                          `${prices[dataIndex].station} · ${format(value)}`,
                        color: colors[1],
                      },
                    ]}
                  />
                ) : (
                  <p>Немає датованих заправок</p>
                )
              ) : months.length ? (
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
                      height: 42, scaleType: "band",
                      data: months,
                      valueFormatter: displayDate,
                    },
                  ]}
                  series={categories.map((label, index) => ({
                    color: colors[index % colors.length],
                    label,
                    stack: "expenses",
                    valueFormatter: (value) =>
                      value ? format(value) + " ₴" : null,
                    data: months.map(
                      (month) =>
                        rows.reduce(
                          (sum, row) =>
                            period(row) === month && category(row) === label
                              ? sum + Math.round((row.paid ?? 0) * 100)
                              : sum,
                          0,
                        ) / 100,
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
              ) : cats.some((x) => x.value > 0) ? (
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
                          color:
                            colors[
                              (byTag ? id : categories.indexOf(x.label)) %
                                colors.length
                            ],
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
                    .map((x, id) => (
                      <div key={x.label}>
                        <span>
                          <i
                            style={{
                              background:
                                colors[
                                  (byTag ? id : categories.indexOf(x.label)) %
                                    colors.length
                                ],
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
        {tab === 1 && (
          <Paper className="card">
            <h3>Витрата за весь період володіння</h3>
            <dl className="filters">
              {["Відстань, км", "Бак, л"].map((label, i) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{drive[i]?.toLocaleString("uk-UA") ?? "—"}</dd>
                </div>
              ))}
            </dl>
            <p>
              {Number.isFinite(km) && km > 0 && whole > 0
                ? `За придбаним пальним — ${format((whole / km) * 100)} л/100 км`
                : "Недостатньо даних для розрахунку."}
            </p>
          </Paper>
        )}
        <h3>
          {["Операції", "Історія заправок", "Історія обслуговування"][tab]}
        </h3>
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
        <Paper className="scroll" tabIndex={0}>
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
                <th scope="col">Дії</th>
              </tr>
            </thead>
            <tbody>
              {mapped.map(({ r, v, cells }) => (
                <Fragment key={r.id}>
                  <tr>
                    {cells.map((value, i) => (
                      <td key={i} data-label={headers[i]}>
                        {i === 0
                          ? displayDate(r.date)
                          : typeof value === "number"
                            ? format(value)
                            : value || "—"}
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
                    <td data-label="Дії">
                      <RowActions
                        item={r}
                        onAction={(action) =>
                          setDialog({
                            action,
                            item: { ...r, visit: v ?? null },
                          })
                        }
                      />
                    </td>
                  </tr>
                </Fragment>
              ))}
            </tbody>
          </table>
          {!rows.length && (
            <p className="empty">За цими фільтрами записів немає.</p>
          )}
        </Paper>
      </section>
      {dialog &&
        (dialog.action === "new" || dialog.action === "edit" ? (
          <EventEditor
            car={car}
            initial={dialog.action === "new" ? undefined : dialog.item}
            onSave={save}
            onClose={close}
          />
        ) : (
          <RecordDialog
            item={dialog.item}
            remove={dialog.action === "delete"}
            close={close}
            onWrite={save}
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
