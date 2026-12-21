import type { SupabaseClient } from "@supabase/supabase-js";
// No identifiers, tokens, or contents are broadcast. The queue is authoritative.
export async function wake(client: SupabaseClient) {
  try {
    const channel = client.channel("vidmitka-queue-v1");
    try {
      await channel.httpSend("check", {}, { timeout: 3500 });
    } finally {
      await client.removeChannel(channel);
    }
  } catch {
    /* The phone also polls. */
  }
}
