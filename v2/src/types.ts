export interface Expense {
  id: string;
  kind: "expense" | "fuel" | "parts" | "visit" | "service";
  version: number;
  comments: string[];
  parts: Visit["parts"];
  station: string;
  odometer_km: number | null;
  visit?: Visit | null;
  date: string;
  category: string;
  title: string;
  paid: number | null;
  liters: number | null;
  status: string;
  note: string;
  tags: string[];
  source: string;
}
export interface Visit {
  expense_id: string;
  date: string;
  service: string;
  description: string;
  odometer_km: number | null;
  labor_total_uah: number | null;
  parts_total_uah: number | null;
  total_uah: number;
  parts: {
    name: string;
    quantity: number;
    unit: string;
    unit_price_uah: number | null;
    amount_uah: number | null;
  }[];
  labor: { name: string; amount_uah: number | null }[];
  comments: string[];
}
export interface Ledger {
  items: Expense[];
  services: Visit[];
  drive: number[];
}
export interface Vehicle {
  vehicle_id: string;
  vehicle_name: string;
  ledger: Ledger;
}
