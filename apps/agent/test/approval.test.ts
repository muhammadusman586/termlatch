import { createInterface } from "node:readline";
import { PassThrough } from "node:stream";
import { expect, it, vi } from "vitest";
import { prompt } from "../src/cli.ts";

it("defaults to deny after one minute and ignores later approval", async () => {
  vi.useFakeTimers();
  const input = new PassThrough();
  const reader = createInterface({ input, terminal: false });
  try {
    const result = prompt(reader);
    vi.advanceTimersByTime(60_000);
    input.write("type\n");
    expect(await result).toBeUndefined();
    expect(reader.listenerCount("line")).toBe(0);
  } finally {
    reader.close();
    vi.useRealTimers();
  }
});
