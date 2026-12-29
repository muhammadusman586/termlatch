import { defineConfig } from "vite";

const policy = [
  "default-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self'",
].join("; ");

export default defineConfig({
  appType: "mpa",
  build: { assetsInlineLimit: 0, modulePreload: { polyfill: false } },
  preview: {
    host: "127.0.0.1",
    port: 4950,
    strictPort: true,
    headers: { "content-security-policy": policy },
  },
});
