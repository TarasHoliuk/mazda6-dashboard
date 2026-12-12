import { Fragment, useState } from "react";
import {
  Button,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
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
  return points.length ? (
    <BarChart
      height={250}
      xAxis={[{ scaleType: "band", data: points.map((p) => p.label) }]}
      series={[{ label, data: points.map((p) => p.value), color: "#a24c38" }]}
    />
  ) : (
    <p>Немає даних</p>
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
      <h4>Деталі та матеріали</h4>
      {v.parts.length ? (
        <ul>
          {v.parts.map((x, i) => (
            <li key={i}>
              {x.name} · {x.quantity} {x.unit} × {format(x.unit_price_uah)} ₴ ·{" "}
              {format(x.amount_uah)} ₴
            </li>
          ))}
        </ul>
      ) : (
        <p>Деталі не деталізовано</p>
      )}
    </details>
  );
}
type Cell = string | number | null;
export default function Dashboard({ car }: { car: Vehicle }) {
  const { items, services, drive } = car.ledger;
  const [tab, setTab] = useState(0),
    [month, M] = useState(""),
    [category, C] = useState(""),
    [tag, T] = useState(""),
    [source, S] = useState(""),
    [pump, P] = useState(""),
    [status, U] = useState("Враховані"),
    [sort, order] = useState([0, -1]),
    [comment, open] = useState<Visit | null>(null),
    [params, setParams] = useState(drive.map(String));
  const base = items.filter(
    (r) =>
      (!month || period(r) === month) &&
      (!category || r.category === category) &&
      (!tag || r.tags.includes(tag)) &&
      (!source || (r.source || "Не вказано") === source),
  );
  const picks = base.filter((r) =>
    status === "Враховані" ? paid(r) : !status || r.status === status,
  );
  const rows =
    tab === 1
      ? picks.filter((r) => fuel(r) && (!pump || station(r) === pump))
      : tab === 2
        ? picks.filter(
            (r) =>
              r.category === "СТО" ||
              services.some((s) => s.expense_id === r.id),
          )
        : picks;
  const total = rows.reduce((s, r) => s + (r.paid ?? 0), 0),
    liters = rows.reduce((s, r) => s + (r.liters ?? 0), 0);
  const monthly = group(rows, period),
    cats = group(rows, (r) => r.category || "Без категорії");
  const prices = group(
    rows.filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.date)),
    (r) => r.date,
    true,
  );
  const whole = items
    .filter((r) => paid(r) && fuel(r))
    .reduce((s, r) => s + (r.liters ?? 0), 0);
  const [km, tank, start, end] = params.map(Number),
    used = whole + (tank * (start - end)) / 100;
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
        ? [
            "Дата",
            "Запис",
            "Тип",
            "Роботи, ₴",
            "Деталі, ₴",
            "Разом, ₴",
            "Коментар",
          ]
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
    const v = services.find((x) => x.expense_id === r.id);
    const kind = /до оплати/i.test(r.status)
      ? "До оплати"
      : /рекоменд|планується/i.test(r.status)
        ? "Рекомендація"
        : v
          ? "Візит"
          : r.tags.includes("Запчастини")
            ? "Придбання деталей"
            : "Запис СТО";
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
              v?.parts_total_uah ?? null,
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
      <h2>{car.vehicle_name}</h2>
      <Tabs
        value={tab}
        onChange={(_, n) => {
          setTab(n);
          order([0, -1]);
          U(n === 2 ? "" : "Враховані");
        }}
        variant="scrollable"
        aria-label="Розділи журналу"
      >
        {["Витрати", "Пальне", "ТО"].map((t) => (
          <Tab label={t} key={t} />
        ))}
      </Tabs>
      <div className="filters">
        <Choice
          title="Місяць"
          value={month}
          change={M}
          options={unique(items.map(period))}
        />
        <Choice
          title="Категорія"
          value={category}
          change={C}
          options={unique(items.map((r) => r.category).filter(Boolean))}
        />
        <Choice
          title="Тег"
          value={tag}
          change={T}
          options={unique(items.flatMap((r) => r.tags))}
        />
        <Choice
          title="Джерело платежу"
          value={source}
          change={S}
          options={unique(items.map((r) => r.source || "Не вказано"))}
        />
        <Choice
          title="Статус"
          value={status}
          change={U}
          options={["Враховані", ...unique(items.map((r) => r.status))]}
        />
        {tab === 1 && (
          <Choice
            title="АЗС"
            value={pump}
            change={P}
            options={unique(items.filter(fuel).map(station))}
          />
        )}
      </div>
      <div className="metrics">
        {metrics.map(([k, v]) => (
          <Paper className="card" key={k}>
            <small>{k}</small>
            <div className="metric">{v}</div>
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
                  height={250}
                  xAxis={[
                    { scaleType: "point", data: prices.map((p) => p.label) },
                  ]}
                  series={[
                    {
                      label: "₴/л",
                      data: prices.map((p) => p.value),
                      color: "#44686b",
                    },
                  ]}
                />
              ) : (
                <p>Немає датованих заправок</p>
              )
            ) : (
              <Bars points={monthly} label="Сума, ₴" />
            )}
          </Paper>
          <Paper className="card">
            <h3>{tab ? "Середня ціна за АЗС" : "Структура витрат"}</h3>
            {tab ? (
              <Bars points={group(rows, station, true)} label="₴/л" />
            ) : cats.some((x) => x.value > 0) ? (
              <PieChart
                height={250}
                series={[
                  {
                    innerRadius: 45,
                    data: cats
                      .filter((x) => x.value > 0)
                      .map((x, id) => ({ ...x, id })),
                  },
                ]}
              />
            ) : (
              <p>Немає даних</p>
            )}
          </Paper>
        </div>
      )}
      {tab === 1 && (
        <Paper className="card">
          <h3>Витрата за весь період володіння</h3>
          <div className="filters">
            {["Відстань, км", "Бак, л", "На початку, %", "Наприкінці, %"].map(
              (l, i) => (
                <TextField
                  key={l}
                  type="number"
                  label={l}
                  value={params[i] ?? ""}
                  onChange={(e) =>
                    setParams(
                      params.map((v, j) => (i === j ? e.target.value : v)),
                    )
                  }
                />
              ),
            )}
          </div>
          <p>
            {params.every((x) => x.trim() !== "") &&
            km > 0 &&
            tank > 0 &&
            [start, end].every((x) => x >= 0 && x <= 100) &&
            used >= 0
              ? "З урахуванням залишку: " +
                format((used / km) * 100) +
                " л/100 км · За придбаним пальним: " +
                format((whole / km) * 100) +
                " л/100 км"
              : "Перевірте параметри розрахунку."}
          </p>
        </Paper>
      )}
      <h3>{["Операції", "Історія заправок", "Історія обслуговування"][tab]}</h3>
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
                  {tab === 2 && i === 6 ? (
                    h
                  ) : (
                    <button
                      onClick={() => order([i, sort[0] === i ? -sort[1] : 1])}
                    >
                      {h}
                      {sort[0] === i ? (sort[1] === 1 ? " ↑" : " ↓") : ""}
                    </button>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {mapped.map(({ r, v, cells }) => (
              <Fragment key={r.id}>
                <tr>
                  {cells.map((value, i) => (
                    <td key={i}>
                      {typeof value === "number" ? format(value) : value || "—"}
                      {tab === 2 &&
                        i === 1 &&
                        (v ? <Details v={v} /> : <small> {r.note}</small>)}
                    </td>
                  ))}
                  {tab === 2 && (
                    <td>
                      {v ? (
                        <Button onClick={() => open(v)}>Коментар</Button>
                      ) : (
                        "—"
                      )}
                    </td>
                  )}
                </tr>
              </Fragment>
            ))}
          </tbody>
        </table>
        {!rows.length && (
          <p className="empty">За цими фільтрами записів немає.</p>
        )}
      </Paper>
      <Dialog
        open={!!comment}
        onClose={() => open(null)}
        aria-labelledby="comment-title"
      >
        <DialogTitle id="comment-title">
          Коментар · {comment?.service}
        </DialogTitle>
        <DialogContent>
          {comment?.comments.length ? (
            <ul>
              {comment.comments.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
          ) : (
            <p>Коментарів немає.</p>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => open(null)}>Закрити</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
