import { defineConfig, devices } from "@playwright/test";

const onMac = (device: (typeof devices)[string]) => ({
  ...device,
  userAgent: device.userAgent.replace(
    "Windows NT 10.0; Win64; x64",
    "Macintosh; Intel Mac OS X 10.15",
  ),
});

export default defineConfig({
  testDir: "browser",
  outputDir: "node_modules/.cache/playwright",
  fullyParallel: true,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  projects: [
    { name: "chromium", use: onMac(devices["Desktop Chrome"]!) },
    { name: "firefox", use: onMac(devices["Desktop Firefox"]!) },
    { name: "webkit", use: onMac(devices["Desktop Safari"]!) },
  ],
});
