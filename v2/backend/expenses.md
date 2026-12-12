# API витрат

Після schema.sql виконайте expenses.sql в SQL Editor потрібного проєкту Supabase. Функція доступна через POST /rest/v1/rpc/save_expense. Інсталяція не змінює журнал. Деплой GitHub Pages не виконує SQL.

Використовуйте клієнт Supabase з активною сесією власника. Для HTTP потрібні apikey з публічним ключем, Authorization з Bearer JWT власника та Content-Type application/json. Сесія адміністратора Supabase і вхід у застосунок мають різні права. Не передавайте токени в чат, репозиторій або журнали. Окремих ключів для бота немає.

## Створення та корекція

Приклад для майбутньої форми на синтетичних даних.

```ts
import { saveExpense } from "./expenses";

const request = {
  id: crypto.randomUUID(),
  changes: {
    title: "Засіб для скла",
    date: "2025-04-12",
    category: "Догляд",
    paid: 125.25,
    source: "Готівка",
    status: "Підтверджено",
  },
};
const item = await saveExpense(client, vehicle.vehicle_id, request);
const updated = await saveExpense(client, vehicle.vehicle_id, {
  id: item.id, expected: item, changes: { tags: ["Скло"] },
});
```

Тіло POST містить p_vehicle (UUID автомобіля), p_id (ID запису), p_changes (об’єкт полів), p_expected (null для створення або весь попередній запис з ledger.items для редагування). Відповідь містить збережений запис. Читання залишається через auto_ledgers з RLS. Після успіху оновіть локальні дані.

- Повторюйте запит із тим самим UUIDv4. Два різні UUID позначають різні події навіть за однакової суми.
- За конфлікту PT409 прочитайте журнал повторно і звірте зміни. Не повторюйте запис із новою версією автоматично.
- Дата має формат YYYY-MM або YYYY-MM-DD. Сума додатна з точністю до копійки. Для категорії «Пальне» потрібні літри. При переході в іншу категорію передайте liters як null.
- Типовий статус «На звірку». Для «Підтверджено» потрібна категорія. Для витрат із деталізацією ТО доступні лише source, note й tags.
- API не видаляє записи та не редагує налаштування автомобіля. Щоб закрити запис, виконайте REVOKE EXECUTE ON FUNCTION public.save_expense(uuid,text,jsonb,jsonb) FROM authenticated.
- npm test у v2 перевіряє міграцію на тимчасовій базі PGlite.
