import { defineConfig, devices } from "@playwright/test";

const onMac = (device: (typeof devices)[string]) => ({
  ...device,
  userAgent: device.userAgent.replace(
    "Windows NT 10.0; Win64; x64",
    "Macintosh; Intel Mac OS X 10.15",
  ),
});

const phones = "keys.spec.ts";

export default defineConfig({
  testDir: "browser",
  outputDir: "node_modules/.cache/playwright",
  fullyParallel: true,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  projects: [
    { name: "chromium", use: onMac(devices["Desktop Chrome"]!), testIgnore: phones },
    { name: "firefox", use: onMac(devices["Desktop Firefox"]!), testIgnore: phones },
    { name: "webkit", use: onMac(devices["Desktop Safari"]!), testIgnore: phones },
    { name: "phone-chromium", use: devices["Pixel 7"]!, testMatch: phones },
    { name: "phone-webkit", use: devices["iPhone 15"]!, testMatch: phones },
  ],
});
