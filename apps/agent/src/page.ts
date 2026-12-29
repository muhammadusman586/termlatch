import { readFileSync, readdirSync } from "node:fs";
import { extname, join } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";

const types = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  [".ico", "image/x-icon"],
  [".woff2", "font/woff2"],
]);

export function loadPage(root: string) {
  const files = new Map<string, { body: Buffer; type: string }>();
  function load(path: string) {
    for (const file of readdirSync(join(root, path), { withFileTypes: true })) {
      const name = path + "/" + file.name;
      if (file.isDirectory()) load(name);
      const type = types.get(extname(name));
      if (type && file.isFile())
        files.set(name, { body: readFileSync(join(root, name)), type });
    }
  }
  load("");
  if (!files.has("/index.html")) throw new Error("Missing index.html");
  return (req: IncomingMessage, res: ServerResponse, host: string) => {
    res.setHeader(
      "Content-Security-Policy",
      [
        "default-src 'none'",
        "base-uri 'none'",
        "frame-ancestors 'none'",
        "form-action 'none'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "font-src 'self'",
        "img-src 'self'",
        `connect-src ws://${host}/terminal`,
      ].join("; "),
    );
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    if (req.method !== "GET" && req.method !== "HEAD") return res.writeHead(405).end();
    const asset = files.get(req.url === "/" ? "/index.html" : (req.url ?? ""));
    if (!asset) return res.writeHead(404).end();
    res.writeHead(200, {
      "Content-Type": asset.type,
      "Content-Length": asset.body.length,
    });
    res.end(req.method === "GET" ? asset.body : undefined);
  };
}
