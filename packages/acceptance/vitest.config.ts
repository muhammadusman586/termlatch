import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.accept.ts"],
    globalSetup: ["test/support/setup.ts"],
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
