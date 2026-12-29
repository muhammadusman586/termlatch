import assert from "node:assert/strict";
import { resolve } from "node:path";
import { local } from "../apps/signalling/local.ts";
import { verify, validate } from "../apps/signalling/verify.mjs";
import config from "../apps/signalling/wrangler.json" with { type: "json" };

const sample = "https://termlatch-trial.example.workers.dev";
validate(sample, config);
assert.throws(() => validate(sample + "/", config));
assert.throws(() => validate(sample, { ...config, preview_urls: true }));
assert.throws(() => validate(sample, { ...config, observability: { enabled: true } }));
const trial = await local(undefined, { enabled: true });
try {
  const test = async (off, alt = trial.https.replace("127.0.0.1", "alternate.invalid")) =>
    verify(
      trial.https,
      [alt],
      resolve("apps/web/dist"),
      off,
      (url) => trial.runtime.dispatchFetch(url),
      async (url, origin) => {
        const response = await trial.runtime.dispatchFetch(url, {
          headers: {
            Upgrade: "websocket",
            Origin: origin,
            "CF-Connecting-IP": "127.0.0.1",
          },
        });
        if (response.webSocket) {
          response.webSocket.accept();
          response.webSocket.close(1000);
        }
        return response.status;
      },
    );
  await test(false);
  await assert.rejects(test(true));
  await trial.disable();
  await test(true);
  await assert.rejects(test(false));
  console.log("Trial and switch-off probes passed on loopback.");
} finally {
  await trial.stop();
}
