import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "browser",
  outputDir: "node_modules/.cache/playwright",
  fullyParallel: true,
  timeout: 15_000,
  projects: [
    { name: "chromium", use: devices["Desktop Chrome"] },
    { name: "firefox", use: devices["Desktop Firefox"] },
    { name: "webkit", use: devices["Desktop Safari"] },
  ],
});
