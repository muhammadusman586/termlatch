import { it, expect, vi } from "vitest";
import { stdin, stdout } from "node:process";
import { readPrompt } from "../src/approval.ts";

vi.mock("node:process", async () => {
  const { EventEmitter } = await import("node:events");
  return {
    stdin: Object.assign(new EventEmitter(), {
      isTTY: true,
      isRaw: false,
      setRawMode: vi.fn(),
      pause: vi.fn(),
      resume: vi.fn(),
    }),
    stdout: { isTTY: true, write: vi.fn() },
  };
});

it("never echoes the entry, discards pasted decisions and restores the original input mode", async () => {
  const controller = new AbortController();
  const entry = readPrompt("code", controller.signal);
  stdin.emit("data", Buffer.from("0027\r"));
  expect((await entry) === "0027").toBe(true);
  expect(
    vi
      .mocked(stdout.write)
      .mock.calls.every(([value]) => !String(value).includes("0027")),
  ).toBe(true);
  const pasted = readPrompt("code", controller.signal);
  stdin.emit("data", Buffer.from("0027\rtype\r"));
  expect(await pasted).toBe("");
  const cancelled = readPrompt("mode", controller.signal);
  controller.abort();
  expect(await cancelled).toBe("");
  expect(stdin.listenerCount("data")).toBe(0);
  expect(stdin.setRawMode).toHaveBeenLastCalledWith(false);
});
