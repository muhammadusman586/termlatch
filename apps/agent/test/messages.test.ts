import { expect, it } from "vitest";
import { connected, endings } from "../src/messages.ts";

it("explains expiry and failure without claiming who opened the link", () => {
  expect(endings.expired).toEqual([
    "",
    "The link expired after five minutes.",
    "Run the command again for a new link.",
  ]);
  expect(endings.failed).toEqual([
    "",
    "The connection failed.",
    "Run the command again for a new link.",
  ]);
  for (const lines of [...Object.values(connected), ...Object.values(endings)]) {
    expect(lines.every((line) => line.length <= 80)).toBe(true);
  }
});
