import { eventKinds, parseDraft, startDraft } from "./eventDraft.ts";
import type { Expense } from "./types";

type Format = "csv" | "json";
type Row = Record<string, unknown>;
const columns = [
  [
    "Дата",
    "date",
    "Обов’язкова, РРРР-ММ-ДД. Крім пробігу можна РРРР-ММ, якщо день невідомий.",
  ],
  [
    "Тип",
    "kind",
    "Обов’язковий. " +
      Object.entries(eventKinds)
        .map(([key, label]) => label + " (" + key + ")")
        .join(", ") +
      ".",
  ],
  [
    "Назва",
    "title",
    "Обов’язкова для витрати й придбання. Для пробігу залиште порожньою.",
  ],
  [
    "Категорія",
    "category",
    "Для витрати обов’язкова власна назва. Для заправки Пальне, для візиту й запчастин СТО підставляються автоматично.",
  ],
  [
    "Теги",
    "tags",
    "Необов’язково, до 32 назв по 100 символів. У CSV розділяйте |, у JSON масив рядків.",
  ],
  ["Джерело платежу", "source", "Обов’язкове для платежів, наприклад Готівка."],
  ["Статус", "status", "Лише Підтверджено, можна залишити порожнім."],
  [
    "Сума, ₴",
    "paid",
    "Обов’язкова додатна сума платежу в гривнях, до 2 знаків після коми. Для пробігу не вказуйте.",
  ],
  [
    "Пробіг, км",
    "odometer_km",
    "Ціле число від 0 до 999999999, обов’язкове для пробігу.",
  ],
  ["АЗС", "station", "Назва станції, обов’язкова лише для заправки."],
  [
    "Літри",
    "liters",
    "Додатний об’єм, до 3 знаків після коми, обов’язковий лише для заправки.",
  ],
  ["СТО", "visit.service", "Назва сервісу, обов’язкова лише для візиту."],
  [
    "Опис візиту",
    "visit.description",
    "Необов’язковий текст для візиту до 10000 символів.",
  ],
  [
    "Роботи, ₴",
    "visit.labor_total_uah",
    "Необов’язкова загальна вартість робіт візиту в гривнях.",
  ],
  [
    "Запчастини, ₴",
    "visit.parts_total_uah",
    "Необов’язкова загальна вартість запчастин візиту. З роботами має дати суму візиту.",
  ],
  [
    "Роботи (JSON)",
    "visit.labor",
    'Необов’язковий масив робіт візиту. name — назва, amount_uah — вартість у гривнях або null. Приклад [{"name":"Огляд","amount_uah":100}].',
  ],
  [
    "Запчастини (JSON)",
    "parts",
    "Необов’язковий масив для придбання або visit.parts для візиту. name — назва, quantity — додатна кількість до 3 десяткових знаків, unit — одиниця виміру, unit_price_uah — ціна й amount_uah — сума у гривнях або null.",
  ],
  [
    "Коментарі",
    "comments",
    "Необов’язково. У CSV кожний коментар з нового рядка в одній клітинці, у JSON масив рядків.",
  ],
  ["Примітка", "note", "Необов’язковий текст до 10000 символів."],
  ["Тип пального", "fuel_type", "Назва з чека до 100 символів."],
  ["До знижки, ₴", "gross_uah", "Сума за пальне без знижки, якщо відома."],
] as const;

export function template(format: Format): string {
  const help =
    "Для пробігу заповніть лише дату, тип і пробіг. Для інших типів заповніть спільні поля та поля свого типу. Невідомі необов’язкові значення залиште порожніми.";
  if (format === "json")
    return JSON.stringify(
      {
        instructions:
          help +
          " Додавайте об’єкти до масиву records. Для візиту вкладіть поля visit.* в об’єкт visit. Для чисел використовуйте десяткову крапку.",
        fields: Object.fromEntries(columns.map(([, key, hint]) => [key, hint])),
        records: [],
      },
      null,
      2,
    );
  return (
    "\uFEFF" +
    [
      columns.map(([title]) => title).join(";"),
      "# " +
        help +
        " Додавайте рядки після підказок. Роздільник колонок — крапка з комою, десятковий знак — кома. Для JSON у клітинках використовуйте десяткову крапку.",
      ...columns.map(([title, , hint]) => "# " + title + " — " + hint),
      "",
    ].join("\r\n")
  );
}

function fail(message: string): never {
  throw new Error(message);
}
function object(value: unknown): Row {
  if (!value || typeof value !== "object" || Array.isArray(value))
    fail("Очікується об’єкт");
  return value as Row;
}
function text(value: unknown) {
  if (value == null) return "";
  if (typeof value !== "string" || value.includes("\0"))
    fail("Потрібне текстове значення");
  return value.trim();
}
function num(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return text(value);
}
function list(value: unknown): unknown[] {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > 200)
    fail("Очікується масив до 200 елементів");
  return value;
}
function jsonArray(value: string) {
  if (!value) return [];
  try {
    return list(JSON.parse(value));
  } catch {
    fail("Перевірте масив JSON робіт або запчастин");
  }
}

function csvObject(values: string[]): Row {
  const [
    date,
    kind,
    title,
    category,
    tags,
    source,
    status,
    paid,
    odometer_km,
    station,
    liters,
    service,
    description,
    labor_total_uah,
    parts_total_uah,
    labor,
    parts,
    comments,
    note,
    fuel_type,
    gross_uah,
  ] = values;
  const isVisit = kind === "visit" || kind === eventKinds.visit;
  return {
    date,
    kind,
    title,
    category,
    tags: tags ? tags.split("|") : [],
    source,
    status,
    paid,
    odometer_km,
    station,
    liters,
    parts: isVisit ? [] : jsonArray(parts),
    comments: comments ? comments.split(/\r?\n/) : [],
    note,
    fuel_type,
    gross_uah,
    visit:
      isVisit ||
      service ||
      description ||
      labor_total_uah ||
      parts_total_uah ||
      labor
        ? {
            service,
            description,
            labor_total_uah,
            parts_total_uah,
            labor: jsonArray(labor),
            parts: isVisit ? jsonArray(parts) : [],
          }
        : null,
  };
}

// Physical start lines remain accurate for quoted multiline comments.
export function readCsv(
  input: string,
  accept: (line: number, values: string[]) => void,
  delimiter = ";",
) {
  let line = 1,
    start = 1,
    quoted = false,
    closed = false,
    field = "",
    fields: string[] = [];
  for (let i = 0; i <= input.length; i++) {
    const c = input[i] ?? "\n";
    if (!quoted && !closed && !field && !fields.length && c === "#") {
      while (i < input.length && !/[\r\n]/.test(input[i])) i++;
      i--;
      continue;
    }
    if (quoted) {
      if (c === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else {
        field += c;
        if (c === "\n") line++;
      }
      continue;
    }
    if (c === delimiter || c === "\n" || c === "\r") {
      fields.push(field);
      field = "";
      closed = false;
      if (c === delimiter) continue;
      if (fields.length > 1 || fields[0].trim()) accept(start, fields);
      if (c === "\r" && input[i + 1] === "\n") i++;
      fields = [];
      start = ++line;
    } else if (c === '"' && !field && !closed) quoted = true;
    else if (closed || c === '"')
      fail("Рядок " + start + " — перевірте лапки CSV");
    else field += c;
  }
  if (quoted) fail("Рядок " + start + " — незакриті лапки CSV");
}

function record(r: Row): Expense {
  const kind = (Object.keys(eventKinds) as Expense["kind"][]).find(
    (k) => r.kind === k || r.kind === eventKinds[k],
  );
  if (!kind) fail("Невідомий тип запису");
  if (text(r.status) && text(r.status) !== "Підтверджено")
    fail("Імпорт підтримує лише статус «Підтверджено»");
  const v = r.visit == null ? {} : object(r.visit);
  if (kind !== "visit" && r.visit != null)
    fail("Поля візиту дозволено лише для візиту");
  const comments = list(r.comments).map(text);
  const vc = list(v.comments).map(text);
  if (
    vc.length &&
    comments.length &&
    JSON.stringify(comments) !== JSON.stringify(vc)
  )
    fail("Коментарі візиту відрізняються від коментарів запису");
  const d = startDraft();
  d.kind = kind;
  d.date = text(r.date);
  d.title = text(r.title);
  d.category = text(r.category);
  d.source = text(r.source);
  d.fuel_type = text(r.fuel_type);
  d.gross_uah = num(r.gross_uah);
  d.station = text(r.station);
  d.liters = num(r.liters);
  d.odometer = num(r.odometer_km ?? v.odometer_km);
  d.paid = num(r.paid);
  d.tags = list(r.tags).map(text);
  d.comment = (comments.length ? comments : vc).join("\n");
  d.service = text(v.service);
  d.description = text(v.description);
  const note = text(r.note);
  if (note.length > 10000) fail("Примітка завелика");
  if (kind !== "fuel" && (d.station || d.liters || d.fuel_type || d.gross_uah))
    fail("АЗС і літри доступні лише для заправки");
  if (kind !== "parts" && list(r.parts).length)
    fail("Перевірте розташування запчастин");
  if (
    kind === "mileage" &&
    (d.source ||
      d.tags.length ||
      d.comment ||
      note ||
      d.paid ||
      (d.title && d.title !== "Пробіг"))
  )
    fail("Для пробігу вкажіть тільки дату, тип і показник");
  d.parts = list(kind === "visit" ? v.parts : r.parts)
    .map(object)
    .map((p) => ({
      name: text(p.name),
      quantity: num(p.quantity),
      unit: text(p.unit),
      price: num(p.unit_price_uah),
      amount: num(p.amount_uah),
    }));
  d.labor = list(v.labor)
    .map(object)
    .map((l) => ({ name: text(l.name), amount: num(l.amount_uah) }));
  const { event, errors } = parseDraft(d);
  if (kind !== "mileage" && /^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(d.date))
    delete errors.date;
  const labels: Record<string, string> = {
    date: "Дата",
    odometer: "Пробіг",
    source: "Джерело платежу",
    station: "АЗС",
    service: "СТО",
    title: "Назва",
    paid: "Сума",
    liters: "Літри",
    category: "Категорія",
    tags: "Теги",
    comment: "Коментарі",
    description: "Опис",
  };
  for (const [key, message] of Object.entries(errors))
    fail(
      (labels[key] ?? (key.startsWith("part") ? "Запчастини" : "Роботи")) +
        " — " +
        message,
    );
  if (d.category && event.category !== d.category)
    fail("Категорія не відповідає типу запису");
  event.note = note;
  const visit = event.visit;
  if (visit) {
    if (
      (text(v.date) && v.date !== d.date) ||
      (num(v.odometer_km) && Number(num(v.odometer_km)) !== event.odometer_km)
    )
      fail("Дата або пробіг візиту не збігаються");
    const money = (value: unknown) => {
      const s = num(value).replace(",", ".");
      if (!s) return null;
      if (!/^\d+(\.\d{1,2})?$/.test(s) || Number(s) >= 1e9)
        fail("Некоректна сума візиту");
      return Number(s);
    };
    if (money(v.total_uah) != null && money(v.total_uah) !== event.paid)
      fail("Сума візиту не збігається");
    const subtotal = (
      raw: unknown,
      calculated: number | null,
      lines: { amount_uah: number | null }[],
    ) => {
      const n = money(raw);
      if (n == null) return calculated;
      if (
        n < (calculated ?? 0) ||
        n > visit.total_uah ||
        (lines.length &&
          lines.every((l) => l.amount_uah != null) &&
          n !== calculated)
      )
        fail("Перевірте підсумок робіт або запчастин");
      return n;
    };
    const labor = (visit.labor_total_uah = subtotal(
      v.labor_total_uah,
      visit.labor_total_uah,
      visit.labor,
    ));
    const parts = (visit.parts_total_uah = subtotal(
      v.parts_total_uah,
      visit.parts_total_uah,
      visit.parts,
    ));
    if (
      labor != null &&
      parts != null &&
      Math.round((labor + parts) * 100) !== Math.round(visit.total_uah * 100)
    )
      fail("Перевірте суму візиту");
  }
  return event;
}

export function parseRecords(
  text: string,
  format: Format,
): { rows: Expense[]; errors: string[] } {
  const rows: Expense[] = [],
    errors: string[] = [];
  const input = text.replace(/^\uFEFF/, "");
  const add = (line: number, read: () => unknown) => {
    try {
      rows.push(record(object(read())));
    } catch (e) {
      errors.push(
        (format === "csv" ? "Рядок " : "Запис ") +
          line +
          " — " +
          (e instanceof Error ? e.message : "Помилка даних"),
      );
    }
  };
  if (format === "json") {
    try {
      const data = JSON.parse(input);
      const values = Array.isArray(data) ? data : data?.records;
      if (!Array.isArray(values)) fail("Потрібен масив");
      values.forEach((value: unknown, i: number) => add(i + 1, () => value));
    } catch {
      errors.push("Перевірте синтаксис JSON і масив записів records");
    }
  } else {
    let order: number[] = [];
    try {
      readCsv(input, (line, fields) => {
        if (!order.length) {
          order = (
            fields.length === columns.length - 2
              ? columns.slice(0, -2)
              : columns
          ).map(([name]) => fields.indexOf(name));
          if (order.includes(-1) || fields.length !== order.length)
            fail(
              "Рядок " + line + " — заголовки мають відповідати шаблону CSV",
            );
        } else
          add(line, () => {
            if (fields.length !== order.length)
              fail("Неправильна кількість колонок");
            return csvObject(
              order.map((i) =>
                fields[i].replace(
                  /^'(?=[\t\r\n]|[\s\p{Cf}]*[=+@\-＝＋＠－])/u,
                  "",
                ),
              ),
            );
          });
      });
      if (!order.length) fail("Не знайдено заголовків CSV");
    } catch (e) {
      errors.push(e instanceof Error ? e.message : "Помилка CSV");
    }
  }
  return { rows, errors };
}

// Ignore database identity, version, vehicle and redundant copies inside visit.
export function fingerprint(r: Expense): string {
  const v = r.visit;
  const norm = (s: string) =>
    s.normalize("NFC").trim().replace(/\s+/g, " ").toLocaleLowerCase("uk");
  return JSON.stringify(
    [
      r.kind,
      r.date,
      r.title,
      r.category,
      r.source,
      r.status,
      r.paid,
      r.odometer_km ?? v?.odometer_km ?? null,
      r.station,
      r.liters,
      r.fuel_type || null,
      r.gross_uah ?? null,
      r.tags.map(norm).sort(),
      r.comments.length ? r.comments : (v?.comments ?? []),
      r.note,
      v?.service,
      v?.description,
      v?.labor_total_uah,
      v?.parts_total_uah,
      (v?.labor ?? []).map((l) => [l.name, l.amount_uah]),
      (v?.parts ?? r.parts).map((p) => [
        p.name,
        p.quantity,
        p.unit,
        p.unit_price_uah,
        p.amount_uah,
      ]),
    ],
    (_, value) => (typeof value === "string" ? norm(value) : value),
  );
}
