import { it, expect } from "vitest";
import { MAX_FRAME_BYTES, parseSignal } from "../src/index.js";

it("counts the complete UTF-8 envelope against the signalling limit", () => {
  const json = JSON.stringify({ t: "offer", body: "a..b.c.d" });
  const full = json.padEnd(MAX_FRAME_BYTES);
  expect(parseSignal(full)).toEqual({ t: "offer", body: "a..b.c.d" });
  expect(parseSignal(full + " ")).toBeUndefined();
  expect(parseSignal(full.slice(0, -1) + "é")).toBeUndefined();
  expect(parseSignal(new TextEncoder().encode(json))).toBeUndefined();
});

it("requires a canonical 128-bit room, exact fields and the current version", () => {
  const join = { v: 1, t: "join", room: "A".repeat(22) };
  expect(parseSignal(JSON.stringify(join))).toEqual(join);
  for (const fields of [
    { v: 2 },
    { room: "B".repeat(22) },
    { room: "A".repeat(21) },
    { key: "forbidden" },
    { t: "exec" },
  ]) {
    expect(parseSignal(JSON.stringify({ ...join, ...fields }))).toBeUndefined();
  }
});
