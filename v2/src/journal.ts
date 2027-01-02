import type { SupabaseClient } from "@supabase/supabase-js";
import type { Expense, Vehicle, Visit } from "./types";

export type PhotoSet = { images: string[]; revision: string };
export const PAGE = 50;
type Tagged = { tag: string; ord: number };
type Indexed = Pick<
  Expense,
  | "id"
  | "version"
  | "kind"
  | "source"
  | "category"
  | "status"
  | "paid"
  | "odometer_km"
> & {
  position: number;
  occurred_on: string | null;
  partial_date: string | null;
  expense_tags: Tagged[];
  fuel_entries: Pick<
    Expense,
    "station" | "liters" | "fuel_type" | "gross_uah"
  > | null;
  service_visits: Pick<
    Visit,
    "service" | "parts_total_uah" | "labor_total_uah"
  > | null;
};
type Detail = Pick<Expense, "id" | "version" | "title" | "note"> & {
  expense_comments: { ord: number; body: string }[];
  expense_parts: (Visit["parts"][number] & { ord: number })[];
  service_visits: {
    description: string;
    service_labor: (Visit["labor"][number] & { ord: number })[];
  } | null;
};
const one = <T>(value: T | T[] | null): T | null =>
  Array.isArray(value) ? (value[0] ?? null) : value;
const ordered = <T extends { ord: number }>(a: T[]) =>
  a.slice().sort((x, y) => x.ord - y.ord);
const projection =
  "id,version,position,kind,occurred_on,partial_date,paid,category,source,status,odometer_km,expense_tags(ord,tag),fuel_entries(*),service_visits(service,labor_total_uah,parts_total_uah)";
const details =
  "id,version,title,note,expense_comments(ord,body),expense_parts(ord,name,quantity,unit,unit_price_uah,amount_uah),service_visits(description,service_labor(ord,name,amount_uah))";

// The index powers whole-period charts and filters. Never use its placeholders
// for editing: only a version-matched, hydrated page can expose row actions.
export function indexRow(row: Indexed): Expense {
  const date = row.occurred_on ?? row.partial_date ?? "";
  const v = one(row.service_visits);
  return {
    id: row.id,
    version: row.version,
    kind: row.kind,
    date,
    title: "",
    paid: row.paid,
    category: row.category ?? "",
    source: row.source ?? "",
    status: row.status,
    note: "",
    tags: ordered(row.expense_tags).map((t) => t.tag),
    comments: [],
    station: one(row.fuel_entries)?.station ?? "",
    ...(row.kind === "fuel"
      ? {
          fuel_type: one(row.fuel_entries)?.fuel_type,
          gross_uah: one(row.fuel_entries)?.gross_uah,
        }
      : {}),
    liters: one(row.fuel_entries)?.liters ?? null,
    odometer_km: row.odometer_km,
    parts: [],
    visit: v
      ? {
          ...v,
          date,
          expense_id: row.id,
          description: "",
          odometer_km: row.odometer_km,
          total_uah: row.paid!,
          comments: [],
          parts: [],
          labor: [],
        }
      : null,
  };
}
export function hydrate(row: Expense, detail: Detail): Expense {
  if (
    detail.id !== row.id ||
    detail.version !== row.version ||
    !!row.visit !== !!one(detail.service_visits)
  )
    throw new Error("stale");
  const comments = ordered(detail.expense_comments).map((x) => x.body);
  const parts = ordered(detail.expense_parts).map(({ ord, ...part }) => part);
  const v = one(detail.service_visits);
  return {
    ...row,
    title: detail.title,
    note: detail.note,
    comments,
    parts: v ? [] : parts,
    visit:
      v && row.visit
        ? {
            ...row.visit,
            comments,
            parts,
            description: v.description,
            labor: ordered(v.service_labor).map(({ ord, ...line }) => line),
          }
        : null,
  };
}

// Constructed inside the authenticated, account-keyed Garage. No personal
// records are persisted to localStorage, the service worker or IndexedDB.
export class Journal {
  private cache = new Map<string, Expense>();
  private names = new Map<string, Map<string, string>>();
  private pending = new Map<string, Promise<Expense[]>>();
  private epoch = 0;
  async readPhotos(car: string, item: string): Promise<PhotoSet> {
    const { data, error } = await this.client.rpc("manage_photos", {
      car,
      item,
    });
    if (error || !data || !Array.isArray(data.images) || !data.revision)
      throw new Error();
    return data;
  }
  async savePhotos(
    car: string,
    item: string,
    expected: string,
    keep_pages: number[],
    additions: string[],
  ): Promise<number> {
    const { data, error } = await this.client.rpc("manage_photos", {
      car,
      item,
      expected,
      keep_pages,
      additions,
    });
    if (error?.code === "PT409")
      throw Error(
        "Фото вже змінилися. Закрийте вікно документів і відкрийте його ще раз.",
      );
    if (error?.code === "PT413")
      throw Error(
        "Сховище фото заповнено. Видаліть непотрібні фото й повторіть спробу.",
      );
    if (error || typeof data?.count !== "number") throw new Error();
    return data.count;
  }
  async photos(car: string, item: string): Promise<string[]> {
    const { data, error } = await this.client.rpc("event_photos", {
      car,
      item,
    });
    if (error) throw error;
    return data ?? [];
  }
  private client: SupabaseClient;
  constructor(client: SupabaseClient) {
    this.client = client;
  }
  clear() {
    this.epoch++;
    this.cache.clear();
    this.names.clear();
    this.pending.clear();
  }
  async assertVersion(vehicle: string, row: Pick<Expense, "id" | "version">) {
    const { data, error } = await this.client
      .from("expenses")
      .select("version")
      .eq("vehicle_id", vehicle)
      .eq("id", row.id)
      .maybeSingle();
    if (error)
      throw Error("Не вдалося перевірити версію запису. Повторіть спробу.");
    if (!data || data.version !== row.version)
      throw Error("Запис змінився або видалений. Відкрийте збіги ще раз.");
  }
  async linkedRows(vehicle: string, ids: string[]) {
    if (!ids.length || ids.length > PAGE) throw Error("Invalid page");
    const { data, error } = await this.client
      .from("expenses")
      .select(projection)
      .eq("vehicle_id", vehicle)
      .in("id", ids)
      .limit(PAGE);
    if (error || !data) throw Error("Недоступний журнал");
    this.clear();
    return this.page(vehicle, (data as unknown as Indexed[]).map(indexRow));
  }
  async cars() {
    const { data, error } = await this.client
      .from("vehicles")
      .select(
        "vehicle_id,vehicle_name,distance_km,make,model,vin,plate,year,active,revision,tank_l,engine,transmission,variant,care_revision,care",
      )
      .order("vehicle_name")
      .order("vehicle_id");
    if (error || !data) throw error;
    return Promise.all(
      data.map(async (current) => {
        const items: Expense[] = [];
        let cursor: number | undefined;
        while (true) {
          let q = this.client
            .from("expenses")
            .select(projection)
            .eq("vehicle_id", current.vehicle_id)
            .order("position")
            .limit(PAGE);
          if (cursor != null) q = q.gt("position", cursor);
          const result = await q;
          if (result.error || !result.data) throw result.error;
          const batch = result.data as unknown as Indexed[];
          items.push(...batch.map(indexRow));
          if (batch.length < PAGE) break;
          cursor = batch[batch.length - 1].position;
        }
        const counts = await this.client.rpc("photo_counts", {
          car: current.vehicle_id,
        });
        const list = items.map((item) => ({
          ...item,
          photoCount: counts.error
            ? undefined
            : Number(counts.data?.[item.id]) || 0,
        }));
        return {
          ...current,
          ledger: {
            items: list,
            drive: [current.distance_km],
            services: list.flatMap((i) => (i.visit ? [i.visit] : [])),
          },
        };
      }),
    ) as Promise<Vehicle[]>;
  }
  // Name sorting is the only operation needing titles beyond the visible page.
  async titles(vehicle: string, ids: string[]) {
    const names = this.names.get(vehicle) ?? new Map<string, string>();
    this.names.set(vehicle, names);
    const missing = ids.filter((id) => !names.has(id));
    for (let i = 0; i < missing.length; i += PAGE) {
      const { data, error } = await this.client
        .from("expenses")
        .select("id,title")
        .eq("vehicle_id", vehicle)
        .in("id", missing.slice(i, i + PAGE))
        .limit(PAGE);
      if (error || !data) throw error;
      for (const row of data) names.set(row.id, row.title);
    }
    return names;
  }
  page(vehicle: string, rows: Expense[]) {
    if (rows.length > PAGE) throw new Error("Page too large");
    const key = (r: Expense) =>
      JSON.stringify([vehicle, r.id, r.version, r.photoCount]);
    const token = JSON.stringify(rows.map(key));
    const request = this.pending.get(token);
    if (request) return request;
    const generation = this.epoch;
    const task = (async () => {
      const hits = rows.map((r) => this.cache.get(key(r)));
      const missing = rows.filter((_, i) => !hits[i]);
      const fresh = new Map<string, Expense>();
      if (missing.length) {
        const { data, error } = await this.client
          .from("expenses")
          .select(details)
          .eq("vehicle_id", vehicle)
          .in(
            "id",
            missing.map((r) => r.id),
          )
          .limit(PAGE);
        if (error || !data) throw error;
        const byId = new Map(
          (data as unknown as Detail[]).map((d) => [d.id, d]),
        );
        for (const row of missing) {
          const detail = byId.get(row.id);
          if (!detail) throw new Error("stale");
          fresh.set(key(row), hydrate(row, detail));
        }
        if (this.epoch === generation) {
          for (const [id, value] of fresh) this.cache.set(id, value);
          while (this.cache.size > 500)
            this.cache.delete(this.cache.keys().next().value!);
        }
      }
      return rows.map((r, i) => hits[i] ?? fresh.get(key(r))!);
    })();
    this.pending.set(token, task);
    const done = () => {
      if (this.pending.get(token) === task) this.pending.delete(token);
    };
    task.then(done, done);
    return task;
  }
}
