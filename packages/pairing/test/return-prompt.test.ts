import { EventEmitter } from "node:events";
import { expect, it, vi } from "vitest";
import { stdin, stdout } from "node:process";
import { readReturnPrompt } from "../src/approval.ts";
vi.mock("node:process", () => ({
  stdin: Object.assign(new EventEmitter(), {
    isTTY: true,
    isRaw: false,
    setRawMode: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
  }),
  stdout: { isTTY: true, write: vi.fn() },
}));
it("asks for the new digits once and masks the Mac entry", async () => {
  const result = readReturnPrompt("code", new AbortController().signal);
  stdin.emit("data", Buffer.from("0123\r"));
  expect(await result).toBe("0123");
  expect(
    vi
      .mocked(stdout.write)
      .mock.calls.map((call) => call[0])
      .join(""),
  ).toBe("Type the four new digits shown on your phone. One try. Code: ****\n");
});
