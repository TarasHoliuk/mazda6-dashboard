// Synthetic journal for the local Vite preview only.
import type { Expense, Vehicle, Visit } from "./types";
const items: Expense[] = [];
function add(
  date: string,
  kind: Expense["kind"],
  category: string,
  title: string,
  paid: number,
  liters: number | null = null,
) {
  const item: Expense = {
    id: crypto.randomUUID(),
    version: 1,
    kind,
    date,
    category,
    title,
    paid,
    liters,
    source: "Картка",
    status: "Підтверджено",
    tags: [],
    comments: [],
    parts: [],
    note: "",
    station: kind === "fuel" ? title : "",
    odometer_km: null,
  };
  items.push(item);
  return item;
}
for (let i = 1; i <= 8; i++) {
  const month = "2025-" + String(i + 2).padStart(2, "0");
  add(
    month + "-05",
    "fuel",
    "Пальне",
    i % 2 ? "OKKO" : "UKRNAFTA",
    20 * (50 + i),
    20,
  );
  add(
    month + "-10",
    "expense",
    "Паркування",
    "Стоянка біля офісу",
    125 * i,
  ).tags = ["Місто"];
  if (i % 2 === 0)
    add(month + "-18", "expense", "Догляд", "Мийка", 80 * i).tags = ["Кузов"];
  if (i % 3 === 0)
    add(
      month + "-21",
      "expense",
      "Аксесуари",
      "Набір для подорожей",
      265 * i,
    ).tags = ["Салон"];
}
const purchase = add("2025-10-22", "parts", "СТО", "Комплект фільтрів", 1380);
purchase.tags = ["Запчастини"];
purchase.parts = [
  {
    name: "Фільтр салону",
    quantity: 1,
    unit: "шт.",
    unit_price_uah: 580,
    amount_uah: 580,
  },
  {
    name: "Масляний фільтр",
    quantity: 2,
    unit: "шт.",
    unit_price_uah: 400,
    amount_uah: 800,
  },
];
const stop = add("2025-10-20", "visit", "СТО", "Планове обслуговування", 2250);
stop.comments = ["Перевірити стан шин на наступному огляді."];
stop.odometer_km = 23500;
const visit: Visit = {
  expense_id: stop.id,
  date: stop.date,
  service: "Міський автосервіс",
  description: "Сезонний огляд і заміна оливи",
  odometer_km: 23500,
  labor_total_uah: 750,
  parts_total_uah: 1500,
  total_uah: 2250,
  parts: [
    {
      name: "Моторна олива",
      quantity: 5,
      unit: "л",
      unit_price_uah: 300,
      amount_uah: 1500,
    },
  ],
  labor: [{ name: "Заміна оливи", amount_uah: 750 }],
  comments: stop.comments,
};
add("2025-10-23", "service", "СТО", "Діагностика", 540);
const demo: Vehicle = {
  vehicle_name: "Mazda 6",
  vehicle_id: crypto.randomUUID(),
  ledger: { items, services: [visit], drive: [2100, 60, 50, 50] },
};
export default demo;
