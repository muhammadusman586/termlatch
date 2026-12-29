import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { request } from "node:https";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export function validate(origin, config) {
  assert.match(
    origin,
    /^https:\/\/termlatch-trial\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.workers\.dev$/,
  );
  assert.equal(config.name, "termlatch-trial");
  assert.equal(config.workers_dev, false);
  assert.equal(config.preview_urls, false);
  assert.equal(config.vars.TRIAL_ORIGIN, "");
  assert.equal(config.assets.run_worker_first, true);
  assert.equal(config.routes, undefined);
  assert.equal(config.route, undefined);
  assert.deepEqual(config.observability, {
    enabled: false,
    logs: { enabled: false, invocation_logs: false },
    traces: { enabled: false },
  });
}

function upgrade(url, origin) {
  return new Promise((resolve, reject) => {
    const key = randomBytes(16).toString("base64");
    const req = request(url, {
      signal: AbortSignal.timeout(10000),
      headers: {
        Origin: origin,
        Connection: "Upgrade",
        Upgrade: "websocket",
        "Sec-WebSocket-Version": "13",
        "Sec-WebSocket-Key": key,
      },
    });
    req.on("error", reject);
    req.on("response", (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on("upgrade", (res, socket) => {
      socket.destroy();
      const accept = createHash("sha1")
        .update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
        .digest("base64");
      resolve(res.headers["sec-websocket-accept"] === accept ? 101 : 0);
    });
    req.end();
  });
}

export async function verify(
  origin,
  alternatives,
  dist,
  off = false,
  get = (url) => fetch(url, { redirect: "manual", signal: AbortSignal.timeout(10000) }),
  socket = upgrade,
) {
  assert(alternatives.length, "Supply the version URL and any other alternate origins");
  const paths = readdirSync(dist, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => join(f.parentPath, f.name).slice(dist.length + 1));
  assert(paths.includes("index.html") && paths.some((path) => path.endsWith(".js")));
  for (const alt of alternatives) {
    const url = new URL(alt);
    assert(
      url.protocol === "https:" && url.origin === alt && alt !== origin,
      "Expected a distinct HTTPS origin",
    );
  }
  for (const base of [origin, ...alternatives]) {
    const closed = off || base !== origin;
    for (const path of ["", ...paths]) {
      const response = await get(base + "/" + path);
      if (closed) {
        assert(
          [403, 404, 503].includes(response.status),
          "Alternate or disabled page must reject requests",
        );
        await response.body?.cancel();
        continue;
      }
      assert.equal(response.status, 200);
      const bytes = Buffer.from(await response.arrayBuffer());
      assert(
        bytes.equals(readFileSync(join(dist, path || "index.html"))),
        "Unexpected asset bytes",
      );
      const expected = {
        "content-security-policy": [
          "default-src 'none'",
          "base-uri 'none'",
          "frame-ancestors 'none'",
          "form-action 'none'",
          "script-src 'self'",
          "style-src 'self' 'unsafe-inline'",
          "font-src 'self'",
          "img-src 'self'",
          "connect-src " + base.replace("https:", "wss:") + "/signal",
        ].join("; "),
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
        "cross-origin-resource-policy": "same-origin",
        "x-frame-options": "DENY",
        "x-content-type-options": "nosniff",
        "permissions-policy": "camera=(), microphone=(), geolocation=()",
      };
      for (const [name, value] of Object.entries(expected))
        assert(response.headers.get(name) === value, "Unexpected " + name);
    }
    const signal = base + "/signal";
    if (closed)
      assert(
        [403, 404, 503].includes(await socket(signal, base)),
        "Signalling still accessible",
      );
    else {
      assert.equal(await socket(signal, "https://wrong.invalid"), 403);
      assert.equal(await socket(signal, base), 101);
    }
  }
}
