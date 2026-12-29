import { build } from "esbuild";
import { Miniflare } from "miniflare";
import { fileURLToPath } from "node:url";

export async function local(ttlMs?: number) {
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL("./src/worker.ts", import.meta.url))],
    write: false,
    bundle: true,
    format: "esm",
  });
  const runtime = new Miniflare({
    host: "127.0.0.1",
    port: 0,
    cf: false,
    logRequests: false,
    enableDevRegistry: false,
    telemetry: { enabled: false },
    workers: [
      {
        config: {
          name: "signalling",
          compatibilityDate: "2026-04-01",
          manifest: {
            mainModule: "worker.mjs",
            modules: {
              "worker.mjs": { type: "esm", contents: bundle.outputFiles[0]!.text },
            },
          },
          env: {
            ROOMS: { type: "durable-object", worker: "signalling", exportName: "Room" },
            ROOM_TTL_MS: { type: "text", value: ttlMs?.toString() ?? "" },
          },
          exports: { Room: { type: "durable-object", storage: "sqlite" } },
        },
      },
    ],
  });
  try {
    const url = await runtime.ready;
    return { origin: url.origin, stop: () => runtime.dispose() };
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
