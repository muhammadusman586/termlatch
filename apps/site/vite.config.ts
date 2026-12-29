import { readFileSync } from "node:fs";
import { defineConfig } from "vite";

type Hosting = { headers: [{ headers: { key: string; value: string }[] }] };

const hosting = JSON.parse(
  readFileSync(new URL("public/vercel.json", import.meta.url), "utf8"),
) as Hosting;
const headers = Object.fromEntries(
  hosting.headers[0].headers.map(({ key, value }) => [key, value]),
);

export default defineConfig({
  appType: "mpa",
  build: { assetsInlineLimit: 0, modulePreload: { polyfill: false } },
  preview: {
    host: "127.0.0.1",
    port: 4950,
    strictPort: true,
    headers,
  },
});
