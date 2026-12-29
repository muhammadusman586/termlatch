import { describe, expect, it } from "vitest";
import { FRAME_SIZE, frameBytes, frameMatches } from "../src/frames.ts";

describe("frame pattern", () => {
  it("matches its own index and direction", () => {
    expect(frameMatches(0, 7, frameBytes(0, 7))).toBe(true);
  });

  it("rejects a flipped byte", () => {
    const frame = frameBytes(1, 3);
    frame[FRAME_SIZE - 1] = (frame[FRAME_SIZE - 1] ?? 0) ^ 1;
    expect(frameMatches(1, 3, frame)).toBe(false);
  });

  it("rejects another index, another direction and a short frame", () => {
    expect(frameMatches(0, 8, frameBytes(0, 7))).toBe(false);
    expect(frameMatches(1, 7, frameBytes(0, 7))).toBe(false);
    expect(frameMatches(0, 7, frameBytes(0, 7).subarray(0, FRAME_SIZE - 1))).toBe(false);
  });
});
