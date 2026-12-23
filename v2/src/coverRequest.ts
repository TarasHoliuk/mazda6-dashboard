import type { SupabaseClient } from "@supabase/supabase-js";
import { wake } from "./wake.ts";

export type Description = {
  make: string;
  model: string;
  year: string;
  body: string;
  color: string;
};
export function coverMessage({ make, model, year, body, color }: Description) {
  const fields = [make, model, year, body, color].map((v) =>
    v.trim().replace(/\s+/g, " "),
  );
  if (!fields[0] || !fields[1] || !fields[4])
    throw Error("Вкажіть марку, модель і колір.");
  if (
    !/^\d{4}$/.test(fields[2]) ||
    +fields[2] < 1886 ||
    +fields[2] > new Date().getFullYear() + 2
  )
    throw Error("Перевірте рік випуску авто.");
  if (fields.some((v) => !/^[-\p{L}\p{N}_.+’'ʼ ]{0,48}$/u.test(v)))
    throw Error("Використайте короткі назви без спеціальних символів.");
  return "cover:v1:" + JSON.stringify(fields);
}
const unpack = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
export type PreviewStage =
  | "connecting"
  | "waking"
  | "queued"
  | "generating"
  | "receiving";
export async function generatePreview(
  client: SupabaseClient,
  description: Description,
  signal: AbortSignal,
  progress: (step: PreviewStage) => void = () => {},
) {
  const message_text = coverMessage(description);
  const j = crypto.randomUUID();
  let submitted = false,
    done = false;
  let started = false;
  let lastWake = -Infinity;
  let submittedAt = 0;
  // Wake signals are hints only. Resending one never submits a second job.
  function requestCheck(force = false) {
    if (!started && (force || Date.now() - lastWake >= 5000)) {
      lastWake = Date.now();
      void wake(client);
    }
  }
  const topic = "cover-" + j;
  const channel = client.channel(topic);
  // Only sealed image bytes travel over the ephemeral channel. Neither the
  // model nor Realtime receives the single-use key from the paired queue.
  const packets = new Set<string>();
  channel.on("broadcast", { event: "started" }, () => {
    if (signal.aborted || done || packets.size) return;
    started = true;
    progress("generating");
  });
  channel.on("broadcast", { event: "preview" }, ({ payload }) => {
    const value = payload?.image;
    if (
      typeof value === "string" &&
      value.length > 64 &&
      value.length <= 700000 &&
      packets.size < 4
    )
      packets.add(value);
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const fail = () =>
        reject(
          Error("Не вдалося підключитися до каналу прев’ю. Спробуйте ще раз."),
        );
      const timer = setTimeout(fail, 10000);
      channel.subscribe((status) => {
        clearTimeout(timer);
        if (status === "SUBSCRIBED") resolve();
        else fail();
      });
    });
    let deadline = Date.now() + 60000;
    while (!signal.aborted && Date.now() < deadline) {
      const { data, error } = await client
        .rpc("assistant_request", submitted ? { j } : { j, message_text })
        .abortSignal(signal);
      if (signal.aborted) break;
      if (error || !data)
        throw Error("Не вдалося перевірити чергу. Перевірте підключення.");
      if (data.state === "offline" && !submitted) {
        progress("waking");
        requestCheck();
      } else if (data.state === "waiting") {
        // The private queue grants three minutes from insertion, not from
        // the first attempt to bring an offline device back online.
        if (!submitted) {
          submittedAt = Date.now();
          deadline = submittedAt + 175000;
          submitted = true;
          requestCheck(true);
        } else requestCheck();
        if (!started)
          progress(Date.now() - submittedAt >= 15000 ? "waking" : "queued");
      } else if (data.state === "done") {
        done = true;
        const secret = data.result?.key;
        if (typeof secret !== "string" || secret.length !== 44)
          throw Error("AI не створив зображення. Спробуйте пізніше.");
        progress("receiving");
        const key = await crypto.subtle.importKey(
          "raw",
          unpack(secret),
          "AES-GCM",
          false,
          ["decrypt"],
        );
        for (let i = 0; i < 40 && !signal.aborted; i++) {
          for (const raw of packets) {
            packets.delete(raw);
            try {
              const packet = unpack(raw);
              const bytes = await crypto.subtle.decrypt(
                {
                  name: "AES-GCM",
                  iv: packet.slice(0, 12),
                  additionalData: new TextEncoder().encode(topic),
                },
                key,
                packet.slice(12),
              );
              return new File([bytes], "preview.webp", { type: "image/webp" });
            } catch {
              /* Ignore unauthenticated broadcasts. */
            }
          }
          await pause(200);
        }
        throw Error(
          "Перервався зв’язок. Повторіть генерацію, залишивши вкладку відкритою.",
        );
      } else
        throw Error(
          submitted
            ? "Час очікування минув. Спробуйте ще раз."
            : "Черга зайнята іншим запитом. Спробуйте трохи пізніше.",
        );
      await pause(2000);
    }
    if (!submitted)
      throw Error(
        "AI-сервер не вийшов на зв’язок за хвилину. Запит не надіслано. Перевірте живлення й доступ Samsung до інтернету.",
      );
    throw Error(
      started
        ? "Генерація не завершилася вчасно. Спробуйте ще раз."
        : "Сервер не підтвердив початок генерації. Перевірте з’єднання Samsung. На телефоні може бути активним режим сну.",
    );
  } finally {
    void client.removeChannel(channel);
    if (!done)
      void client.rpc("assistant_request", { j, discard: true }).then(() => {});
  }
}
