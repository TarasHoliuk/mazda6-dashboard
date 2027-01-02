import { useState } from "react";
import { Alert, Button, Stack, TextField } from "@mui/material";
import { lookup, ua, schedule, type decodeSpec } from "./specification";
import type { Vehicle } from "./types";
import type { Work } from "./care";
type Found = ReturnType<typeof decodeSpec>;
export function VinLookup({
  vin,
  plate,
  apply,
}: {
  vin: string;
  plate: string;
  apply: (fields: Partial<Found>) => void;
}) {
  const [data, set] = useState<Found>();
  const [busy, lock] = useState(false);
  const [failed, fail] = useState(false);
  return (
    <details style={{ margin: "8px 0 18px" }}>
      <summary style={{ cursor: "pointer" }}>Знайти модифікацію за VIN</summary>
      <Stack spacing={1} mt={1}>
        <small>
          Лише після натискання кнопки VIN буде надіслано до NHTSA vPIC (США).
          Для інших ринків можливі пропуски. Звірте дані з техпаспортом.
        </small>
        <Button
          disabled={busy || !/^[A-HJ-NPR-Z0-9]{13}\d{4}$/.test(vin)}
          onClick={async () => {
            lock(true);
            fail(false);
            set(undefined);
            try {
              set(await lookup(vin));
            } catch {
              fail(true);
            } finally {
              lock(false);
            }
          }}
        >
          {busy ? "Пошук…" : "Перевірити VIN через NHTSA"}
        </Button>
        {!vin && plate && (
          <small>
            За номерним знаком автоматичний пошук недоступний. Перевірте дані у{" "}
            <a href="https://driver.gov.ua/" target="_blank" rel="noreferrer">
              Кабінеті водія
            </a>{" "}
            або введіть VIN.
          </small>
        )}
        {failed && (
          <Alert severity="info">
            Не вдалося однозначно визначити авто. Заповніть дані вручну.
          </Alert>
        )}
        {data && (
          <>
            <b>{[data.make, data.model, data.year].join(" ")}</b>
            <span>Двигун · {data.engine || "Уточніть вручну"}</span>
            <span>Коробка · {data.transmission || "Уточніть вручну"}</span>
            <span>Модифікація · {data.variant || "Уточніть вручну"}</span>
            <Button
              onClick={() =>
                apply(
                  Object.fromEntries(Object.entries(data).filter(([, v]) => v)),
                )
              }
            >
              Заповнити порожні поля
            </Button>
          </>
        )}
      </Stack>
    </details>
  );
}
export function Schedule({
  car,
  jobs,
  choose,
}: {
  car: Vehicle;
  jobs: Work[];
  choose: (job: Work) => void;
}) {
  const list = schedule(car);
  const [manual, edit] = useState(false);
  const [message, fail] = useState("");
  return (
    <details className="care-work">
      <summary>Порівняти з регламентом</summary>
      <Stack spacing={1}>
        <p>
          {[
            car.vehicle_name,
            car.year,
            car.engine || "Уточніть двигун",
            car.transmission || "Уточніть коробку",
            car.variant,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
        {list.length ? (
          <>
            <a href={list[0].source} target="_blank" rel="noreferrer">
              Карта ТО Mazda Україна · {list[0].conditions}
            </a>
            <small>
              Перевірте ринок і модифікацію. Карта охоплює перші 5 років або 100
              000 км. Першу рекомендовану заміну оливи на 5 000 км не включено в
              повторний інтервал. Для важких умов або за сигналом авто
              обслуговування може знадобитися раніше. Звіртеся з інструкцією
              вашого авто.
            </small>
            {list.map((j) => {
              const old = jobs.find((w) => w.id === j.id);
              return (
                <div className="care-suggest" key={j.id}>
                  <b>{j.name}</b>
                  <div>
                    Карта · {j.km?.toLocaleString("uk-UA")} км або {j.months}{" "}
                    міс.
                  </div>
                  <div>
                    Мій план · {old?.km || "—"} км / {old?.months || "—"} міс.
                  </div>
                  <Button onClick={() => choose(j)}>
                    Перевірити цей рядок
                  </Button>
                </div>
              );
            })}
            <small>Для оливи КПП в цій карті інтервал не встановлено.</small>
          </>
        ) : (
          <small>
            Готового збігу немає. Для автоматичного порівняння доступні Mazda 6
            2012–2017, бензин 2.0 або 2.5 AT. Додайте точні дані в паспорт або
            вкажіть джерело вручну.
          </small>
        )}
        {/mazda|мазда/i.test(car.vehicle_name) && (
          <a target="_blank" rel="noreferrer" href={ua}>
            Регламент Mazda Україна
          </a>
        )}
        <Button onClick={() => edit(!manual)}>
          Порівняти рядок з іншого документа
        </Button>
        {manual && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget),
                get = (k: string) => String(f.get(k) || "").trim();
              const km = Number(get("km")) || undefined,
                months = Number(get("months")) || undefined;
              if (
                !/^https:\/\//i.test(get("source")) ||
                !get("market") ||
                !get("conditions") ||
                (!km && !months)
              )
                return fail("Укажіть джерело HTTPS, ринок, умови й інтервал.");
              const old = jobs.find((j) => j.id === get("id"));
              if (!old) return;
              choose({
                ...old,
                km,
                months,
                source: get("source"),
                conditions: get("conditions"),
                market: get("market"),
              });
            }}
          >
            <Stack spacing={2}>
              <small>
                Почніть із документації виробника для України. Для імпортованого
                авто звірте ринок постачання.
              </small>
              <TextField
                label="Робота"
                select
                name="id"
                slotProps={{
                  select: { native: true },
                  inputLabel: { shrink: true },
                }}
              >
                {jobs.map((j) => (
                  <option value={j.id} key={j.id}>
                    {j.name} · {j.km ?? "—"} км / {j.months ?? "—"} міс.
                  </option>
                ))}
              </TextField>
              <TextField
                name="source"
                required
                label="Посилання виробника"
                type="url"
              />
              <TextField
                name="market"
                required
                label="Ринок"
                defaultValue="Україна"
              />
              <TextField
                name="conditions"
                required
                label="Умови експлуатації"
              />
              <div className="care-metrics">
                <TextField
                  name="km"
                  type="number"
                  label="Км"
                  slotProps={{ htmlInput: { min: 1, max: 9999999 } }}
                />
                <TextField
                  name="months"
                  type="number"
                  label="Місяці"
                  slotProps={{ htmlInput: { min: 1, max: 600 } }}
                />
              </div>
              {message && <small>{message}</small>}
              <Button type="submit">Перевірити перед збереженням</Button>
            </Stack>
          </form>
        )}
      </Stack>
    </details>
  );
}
