import assert from "node:assert/strict";
import { generatePreview } from "../src/coverRequest.ts";

const fields = {
  make: "Mazda",
  model: "6",
  year: "2015",
  body: "седан",
  color: "білий",
};
async function testQueue(offlineSeconds, delaySeconds, renderSeconds) {
  const clock = Date.now,
    timer = globalThis.setTimeout;
  let now = 0,
    jobId,
    accepted,
    ack = false,
    removed = 0,
    discarded = 0;
  const attempts = [],
    pings = [],
    stages = [],
    handlers = {};
  const channel = {
    on(_, { event }, callback) {
      handlers[event] = callback;
      return this;
    },
    subscribe(cb) {
      cb("SUBSCRIBED");
    },
  };
  const client = {
    channel(name) {
      return name === "vidmitka-queue-v1"
        ? {
            httpSend: async () => {
              pings.push(now);
            },
          }
        : channel;
    },
    async removeChannel(c) {
      if (c === channel) removed++;
    },
    rpc(name, { j, message_text, discard }) {
      assert.equal(name, "assistant_request");
      jobId ??= j;
      assert.equal(j, jobId);
      if (discard) {
        discarded++;
        return Promise.resolve({});
      }
      return {
        abortSignal: async () => {
          if (message_text) {
            assert.equal(accepted, undefined);
            attempts.push(now);
            if (now < offlineSeconds * 1000)
              return { data: { state: "offline" } };
            accepted = now;
          }
          assert.notEqual(accepted, undefined);
          if (now - accepted >= delaySeconds * 1000 && !ack) {
            ack = true;
            handlers.started({ payload: {} });
          }
          if (now - accepted < (delaySeconds + renderSeconds) * 1000)
            return { data: { state: "waiting" } };
          const key = await crypto.subtle.generateKey(
            { name: "AES-GCM", length: 256 },
            true,
            ["encrypt"],
          );
          const iv = crypto.getRandomValues(new Uint8Array(12));
          const ciphertext = await crypto.subtle.encrypt(
            {
              name: "AES-GCM",
              iv,
              additionalData: new TextEncoder().encode("cover-" + j),
            },
            key,
            new Uint8Array(128),
          );
          handlers.preview({
            payload: {
              image: Buffer.concat([iv, Buffer.from(ciphertext)]).toString(
                "base64",
              ),
            },
          });
          return {
            data: {
              state: "done",
              result: {
                key: Buffer.from(
                  await crypto.subtle.exportKey("raw", key),
                ).toString("base64"),
              },
            },
          };
        },
      };
    },
  };
  try {
    Date.now = () => now;
    globalThis.setTimeout = (fn, ms) =>
      ms === 10000 ? timer(fn, ms) : ((now += ms), queueMicrotask(fn));
    const result = generatePreview(
      client,
      fields,
      new AbortController().signal,
      (x) => stages.push(x),
    );
    if (offlineSeconds > 60) {
      await assert.rejects(result, /не вийшов на зв’язок/);
      assert.equal(accepted, undefined);
      assert.equal(discarded, 1);
      assert.equal(now, 60000);
      assert(!stages.includes("generating"));
    } else {
      const img = await result;
      assert.equal(img.size, 128);
      assert.equal(accepted, offlineSeconds * 1000);
      assert.equal(stages.filter((x) => x === "generating").length, 1);
      assert.equal(stages.at(-1), "receiving");
      assert.equal(discarded, 0);
      assert(pings.every((t) => t < accepted + delaySeconds * 1000));
    }
    assert.equal(removed, 1);
    assert(pings.length > 1 && pings.length < 20);
  } finally {
    Date.now = clock;
    globalThis.setTimeout = timer;
  }
}
await testQueue(120, 0, 0);
await testQueue(48, 16, 136);
await testQueue(0, 32, 24);
console.log(
  "PASS sleeping worker, one request per lease, wake retries, progress, sealed preview",
);
