import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { local } from "../local.ts";
import config from "../wrangler.json" with { type: "json" };

let trial: Awaited<ReturnType<typeof local>>;
const root = new URL("../" + config.assets.directory + "/", import.meta.url);
const marker = "private-trial-marker";
const body = "fixture..nonce." + marker + ".tag";
const id = () => randomBytes(16).toString("base64url");

beforeAll(async () => {
  execFileSync("pnpm", ["--filter", "@termlatch/web", "build"], {
    cwd: fileURLToPath(new URL("../../../", import.meta.url)),
  });
  trial = await local(undefined, { enabled: true });
}, 30000);

afterAll(async () => trial?.stop());

function upgrade(origin = trial.https, path = "/signal") {
  return trial.runtime.dispatchFetch(trial.https + path, {
    headers: { Upgrade: "websocket", Origin: origin, "CF-Connecting-IP": "127.0.0.1" },
  });
}

it("keeps public routes, previews, request logs and traces off by default", () => {
  expect(config.assets.run_worker_first).toBe(true);
  expect(config.workers_dev).toBe(false);
  expect(config.preview_urls).toBe(false);
  expect(config.vars.TRIAL_ORIGIN).toBe("");
  expect(config.observability).toEqual({
    enabled: false,
    logs: { enabled: false, invocation_logs: false },
    traces: { enabled: false },
  });
  expect(config.migrations[0]!.new_sqlite_classes).toEqual(["Trial"]);
});

it("serves every built file through the Worker with the same strict headers", async () => {
  const files = readdirSync(root, { recursive: true, withFileTypes: true }).filter((f) =>
    f.isFile(),
  );
  expect(files.some((f) => f.name.endsWith(".js"))).toBe(true);
  expect(files.some((f) => f.name.endsWith(".css"))).toBe(true);
  const base = fileURLToPath(root);
  const paths = files.map((f) => relative(base, join(f.parentPath, f.name)));
  for (const path of ["", ...paths]) {
    const res = await trial.runtime.dispatchFetch(trial.https + "/" + path);
    expect(res.status, path).toBe(200);
    expect(
      Buffer.from(await res.arrayBuffer()).equals(
        readFileSync(new URL(path || "index.html", root)),
      ),
      path,
    ).toBe(true);
    expect(res.headers.get("content-security-policy")).toBe(
      [
        "default-src 'none'",
        "base-uri 'none'",
        "frame-ancestors 'none'",
        "form-action 'none'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "font-src 'self'",
        "img-src 'self'",
        "connect-src " + trial.https.replace("https:", "wss:") + "/signal",
      ].join("; "),
    );
    expect(Object.fromEntries(res.headers)).toMatchObject({
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "cross-origin-resource-policy": "same-origin",
      "x-frame-options": "DENY",
      "x-content-type-options": "nosniff",
      "permissions-policy": "camera=(), microphone=(), geolocation=()",
    });
  }
  const head = await trial.runtime.dispatchFetch(trial.https + "/", { method: "HEAD" });
  expect(head.status).toBe(200);
  expect(head.headers.get("cache-control")).toBe("no-store");
  expect(await head.text()).toBe("");
  expect((await trial.runtime.dispatchFetch(trial.origin + "/")).status).toBe(403);
});

it("refuses other origins, paths and query strings before upgrading", async () => {
  expect((await upgrade("https://127.0.0.1")).status).toBe(403);
  expect((await upgrade("null")).status).toBe(403);
  expect((await upgrade(trial.origin)).status).toBe(403);
  expect((await upgrade(trial.https, "/signal?room=" + marker)).status).toBe(400);
  expect((await upgrade(trial.https, "/other")).status).toBe(404);
});

it("caps live rooms, releases capacity and never writes room data or logs", async () => {
  const room = id();
  const open = async (key: string, allow = true) => {
    const res = await upgrade();
    expect(res.status).toBe(101);
    const ws = res.webSocket!;
    ws.accept();
    const result = new Promise<string>((resolve) => {
      ws.addEventListener("message", (e) => resolve(String(e.data)));
      ws.addEventListener("close", () => resolve("closed"));
    });
    ws.send(JSON.stringify({ t: "register", v: 1, room: key, body }));
    expect(await result).toBe(allow ? '{"t":"registered"}' : "closed");
    return ws;
  };
  const sockets = await Promise.all(
    [room, ...Array.from({ length: 7 }, id)].map((key) => open(key)),
  );
  const ninth = id();
  await open(ninth, false);
  const storage = await trial.runtime.unsafeGetDurableObjectStorage(
    config.name,
    "Trial",
    { name: "trial" },
  );
  expect(
    await storage.exec(
      "SELECT name FROM sqlite_schema WHERE name != '__miniflare_do_name'",
    ),
  ).toEqual([]);
  const first = sockets.shift()!;
  const closed = new Promise<void>((resolve) =>
    first.addEventListener("close", () => resolve()),
  );
  first.close();
  await closed;
  sockets.push(await open(ninth));
  for (const ws of sockets) ws.close();
  expect(trial.logs.join("\n")).not.toContain(room);
  expect(trial.logs.join("\n")).not.toContain(marker);
}, 15000);

it("switches off both static assets and new upgrades", async () => {
  await trial.disable();
  for (const path of ["/", "/favicon.svg"]) {
    expect((await trial.runtime.dispatchFetch(trial.https + path)).status).toBe(503);
  }
  expect((await upgrade()).status).toBe(503);
}, 20000);
