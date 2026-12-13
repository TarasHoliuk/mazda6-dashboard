import type { SupabaseClient } from "@supabase/supabase-js";
import type { Expense } from "./types";

export function persistEvent(
  client: SupabaseClient,
  vehicle: string,
  event: Expense,
  remove: boolean,
) {
  const args = { p_vehicle: vehicle, p_version: event.version };
  return remove
    ? client.rpc("delete_event", { ...args, p_id: event.id })
    : client.rpc("write_event", {
        ...args,
        p_event:
          event.kind === "mileage"
            ? {
                id: event.id,
                kind: event.kind,
                date: event.date,
                odometer_km: event.odometer_km,
              }
            : event,
      });
}
