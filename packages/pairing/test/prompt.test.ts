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

it.each([
  ["code", "0028", "7", "0027"],
  ["mode", "typx", "e", "type"],
] as const)(
  "echoes only the typed %s and erases one character at a time",
  async (step, typed, last, answer) => {
    const output = vi.mocked(stdout.write);
    output.mockClear();
    const entry = readPrompt(step, new AbortController().signal);
    const question = output.mock.calls.map(([text]) => text).join("");
    expect(
      question.endsWith(step === "code" ? "Code: " : "Answer (view or type): "),
    ).toBe(true);
    expect(question).not.toMatch(/\d{4}/);
    expect(question.split("\n").every((line) => line.length <= 80)).toBe(true);
    output.mockClear();
    stdin.emit("data", Buffer.from("\x7f" + typed));
    stdin.emit("data", Buffer.from("\b" + last + "x\x7f\r"));
    expect(await entry).toBe(answer);
    expect(output.mock.calls.map(([text]) => text).join("")).toBe(
      typed + "\b \b" + last + "x\b \b\n",
    );
  },
);

it("distinguishes Ctrl+C from empty input in raw mode", async () => {
  const entry = readPrompt("code", new AbortController().signal);
  stdin.emit("data", Buffer.from("\x03"));
  expect(await entry).toBeUndefined();
  expect(stdin.setRawMode).toHaveBeenLastCalledWith(false);
});

it("discards pasted decisions and restores the original input mode", async () => {
  const controller = new AbortController();
  const pasted = readPrompt("code", controller.signal);
  stdin.emit("data", Buffer.from("0027\rtype\r"));
  expect(await pasted).toBe("");
  const cancelled = readPrompt("mode", controller.signal);
  controller.abort();
  expect(await cancelled).toBe("");
  expect(stdin.listenerCount("data")).toBe(0);
  expect(stdin.setRawMode).toHaveBeenLastCalledWith(false);
});
