import { build } from "esbuild";
import { Log, Miniflare, type MiniflareOptions } from "miniflare";
import { fileURLToPath } from "node:url";
import config from "./wrangler.json" with { type: "json" };

export async function local(ttlMs?: number, trial?: { enabled: boolean }) {
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL(config.main, import.meta.url))],
    write: false,
    bundle: true,
    external: ["cloudflare:workers"],
    format: "esm",
  });
  const logs: string[] = [];
  class Capture extends Log {
    protected log(message: string) {
      logs.push(message);
    }
  }
  const { name, assets } = config;
  const relay = config.durable_objects.bindings[0]!;
  const options = (origin: string): MiniflareOptions => ({
    host: "127.0.0.1",
    inspectorHost: "127.0.0.1",
    port: 0,
    cf: false,
    logRequests: false,
    enableDevRegistry: false,
    telemetry: { enabled: false },
    ...(trial && {
      log: new Capture(),
      unsafeInspectDurableObjects: true,
      handleStructuredLogs: (entry: unknown) => logs.push(JSON.stringify(entry)),
    }),
    workers: [
      {
        config: {
          name,
          compatibilityDate: config.compatibility_date,
          manifest: {
            mainModule: "worker.mjs",
            modules: {
              "worker.mjs": { type: "esm", contents: bundle.outputFiles[0]!.text },
            },
          },
          ...(trial && {
            assets: {
              directory: fileURLToPath(new URL(assets.directory, import.meta.url)),
              hasUserWorker: true,
              runWorkerFirst: assets.run_worker_first,
              htmlHandling: assets.html_handling as "none",
            },
          }),
          env: {
            ...(trial && { [assets.binding]: { type: "assets" as const } }),
            [relay.name]: {
              type: "durable-object",
              worker: name,
              exportName: relay.class_name,
            },
            TRIAL_ORIGIN: { type: "text", value: origin },
            ROOM_TTL_MS: { type: "text", value: ttlMs?.toString() ?? "" },
          },
          exports: { [relay.class_name]: { type: "durable-object", storage: "sqlite" } },
        },
      },
    ],
  });
  const runtime = new Miniflare(options(trial ? config.vars.TRIAL_ORIGIN : "loopback"));
  try {
    const url = await runtime.ready;
    const https = "https://" + url.host;
    const disable = () => runtime.setOptions(options(config.vars.TRIAL_ORIGIN));
    if (trial?.enabled) await runtime.setOptions(options(https));
    return {
      origin: url.origin,
      stop: () => runtime.dispose(),
      logs,
      runtime,
      https,
      disable,
    };
  } catch (error) {
    await runtime.dispose();
    throw error;
  }
}

if (import.meta.main) {
  const runtime = await local();
  process.once("SIGINT", runtime.stop);
  process.once("SIGTERM", runtime.stop);
  console.log(`Listening on ${runtime.origin}/signal`);
}
