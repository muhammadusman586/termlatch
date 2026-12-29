import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

const home = fileURLToPath(new URL(".", import.meta.url));
const port = Number(process.env.PORT ?? 4910);
const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};

const policy = [
  "default-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'self'",
  "form-action 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "img-src 'self'",
].join("; ");

createServer(async (request, response) => {
  try {
    const { pathname } = new URL(request.url, "http://127.0.0.1");
    let path = normalize(join(home, decodeURIComponent(pathname)));
    if (!path.startsWith(home)) throw new Error("outside");
    if (path.endsWith(sep)) path = join(path, "index.html");
    const type = types[extname(path)];
    if (!type) throw new Error("unknown type");
    const body = await readFile(path);
    if (pathname === "/cord/") response.setHeader("content-security-policy", policy);
    response.writeHead(200, { "content-type": type, "cache-control": "no-store" });
    response.end(body);
  } catch {
    response.writeHead(404, { "content-type": "text/plain" });
    response.end("Not found");
  }
}).listen(port, "127.0.0.1", () => console.log(`http://127.0.0.1:${port}/`));
