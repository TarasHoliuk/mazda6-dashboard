import type { Vehicle } from "./types.ts";
import type { Work } from "./care.ts";
export function decodeSpec(x: Record<string, string>) {
  const clean = (key: string) =>
    typeof x[key] === "string" &&
    !/^(not applicable|unknown|n\/a)$/i.test(x[key])
      ? x[key].trim()
      : "";
  const liters = Number(clean("DisplacementL"));
  const transmission = [
    clean("TransmissionStyle"),
    clean("TransmissionSpeeds") && clean("TransmissionSpeeds") + " ст.",
  ]
    .filter(Boolean)
    .join(" ");
  const engine = [
    liters > 0 && liters < 25 ? Number(liters.toFixed(2)) + " л" : "",
    clean("EngineModel"),
    clean("FuelTypePrimary"),
    clean("Turbo") === "Yes" ? "Turbo" : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return {
    make: clean("Make"),
    model: clean("Model"),
    year: clean("ModelYear"),
    engine,
    transmission,
    variant: [clean("Series"), clean("Trim"), clean("DriveType")]
      .filter(Boolean)
      .join(" · "),
  };
}
export async function lookup(vin: string) {
  if (!/^[A-HJ-NPR-Z0-9]{13}\d{4}$/.test(vin)) throw Error();
  const response = await fetch(
    "https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/" +
      vin +
      "?format=json",
    {
      referrerPolicy: "no-referrer",
      credentials: "omit",
      cache: "no-store",
      signal: AbortSignal.timeout(12000),
    },
  );
  if (!response.ok) throw Error();
  const row = (await response.json()).Results?.[0];
  if (!row || !row.Make || row.ErrorCode !== "0") throw Error();
  return decodeSpec(row);
}
export const ua = "https://mazda.ua/owners/overview/service-schedules/";
export function schedule(car: Vehicle): Work[] {
  const model = (
    car.make && car.model ? car.make + car.model : car.vehicle_name
  )
    .toLowerCase()
    .replace(/[ -]/g, "");
  const engine = car.engine?.toLowerCase().replace(",", ".") ?? "";
  const auto =
    /автомат|акпп|automatic|(^|[^a-z])a[ /-]?t([^a-z]|$)|\dат\b/i.test(
      car.transmission ?? "",
    );
  const liter = /(?:^|\D)(2\.[05])(?:$|[^0-9])/.exec(engine)?.[1];
  if (
    !/^(mazda|мазда)(mazda)?6$/.test(model) ||
    !auto ||
    !liter ||
    !car.year ||
    car.year < 2012 ||
    car.year > 2017 ||
    /turbo|турбо|2\.5\s*[tт]|дизел|diesel|hybrid|гібрид/i.test(
      engine + " " + car.variant,
    )
  )
    return [];
  const source =
    "https://mazda.ua/files/" +
    (liter === "2.5" ? "5/1/5186810-m625at.pdf" : "3/6/367bbb4-m620at.pdf");
  return [
    { id: "basic", name: "Базове ТО", km: 20000, months: 12 },
    { id: "fluid", name: "Гальмівна рідина", km: 40000, months: 24 },
    { id: "cabin", name: "Фільтр салону", km: 40000, months: 24 },
    { id: "air", name: "Повітряний фільтр двигуна", km: 60000, months: 36 },
  ].map((j) => ({
    ...j,
    source,
    market: "Україна",
    conditions: "Mazda 6 " + liter + " AT · бензин, звичайні умови",
    links: [],
  }));
}
