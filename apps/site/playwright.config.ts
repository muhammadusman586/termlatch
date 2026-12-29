import { defineConfig, devices } from "@playwright/test";

const origin = "http://127.0.0.1:4951";

export default defineConfig({
  testDir: "browser",
  outputDir: "node_modules/.cache/playwright",
  fullyParallel: true,
  timeout: 240_000,
  expect: { timeout: 60_000 },
  use: { baseURL: origin },
  webServer: {
    command: "vite preview --port 4951 --bypass-lock",
    url: origin,
    reuseExistingServer: false,
  },
  projects: [
    { name: "chromium", use: devices["Desktop Chrome"]! },
    { name: "firefox", use: devices["Desktop Firefox"]! },
    { name: "webkit", use: devices["Desktop Safari"]! },
  ],
});
