import type { SupabaseClient } from "@supabase/supabase-js";
import type { Expense } from "./types";

type Fields = Omit<Expense, "id">;
type Write =
  | { id: string; changes: Pick<Fields, "date" | "title" | "category" | "paid"> & Partial<Fields>; expected?: never }
  | { id: string; changes: Partial<Fields>; expected: Expense };

// Use crypto.randomUUID() once per new event and retain it on retries.
export async function saveExpense(client: SupabaseClient, vehicle: string, write: Write): Promise<Expense> {
  const { data, error } = await client.rpc("save_expense", {
    p_vehicle: vehicle,
    p_id: write.id,
    p_changes: write.changes,
    p_expected: write.expected ?? null,
  });
  if (error) throw error;
  return data as Expense;
}
