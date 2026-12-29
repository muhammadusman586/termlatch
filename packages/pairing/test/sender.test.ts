import { expect, it, vi } from "vitest";
import { MAX_FRAME_BYTES } from "@termlatch/protocol";
import { terminalSender } from "../src/sender.ts";

function setup() {
  const lost = vi.fn();
  const frames: (string | Uint8Array)[] = [];
  const dc = {
    readyState: "open",
    bufferedAmount: 0,
    bufferedAmountLowThreshold: 0,
    onbufferedamountlow: null as null | (() => void),
    send(data: string | Uint8Array) {
      frames.push(data);
      dc.bufferedAmount += typeof data === "string" ? data.length : data.byteLength;
    },
  };
  const sender = terminalSender(dc as unknown as RTCDataChannel, lost);
  function drain() {
    dc.bufferedAmount = 0;
    dc.onbufferedamountlow?.();
  }
  return { dc, frames, sender, drain, lost };
}

it("maintains order across low-water events without retaining the caller's buffers", async () => {
  const { frames, sender, drain, lost, dc } = setup();
  const data = new Uint8Array(MAX_FRAME_BYTES);
  for (let index = 0; index < 62; index++) {
    data.fill(index);
    expect(sender.send(data)).toBe(true);
  }
  await Promise.resolve();
  expect(frames).toHaveLength(16);
  expect(dc.bufferedAmountLowThreshold).toBe(128 * 1024);
  sender.send("resize");
  for (let count = 0; count < 3; count++) drain();
  expect(frames.map((frame) => (typeof frame === "string" ? frame : frame[0]))).toEqual([
    ...Array.from({ length: 62 }, (_, index) => index),
    "resize",
  ]);
  expect(lost).not.toHaveBeenCalled();
});

it.each([
  [MAX_FRAME_BYTES, 129],
  [8, 257],
  [MAX_FRAME_BYTES + 1, 1],
])(
  "refuses a whole oversized burst of %i-byte frames and accepts later input",
  async (size, count) => {
    const { dc, frames, sender, drain, lost } = setup();
    dc.bufferedAmount = 512 * 1024;
    const previous = Uint8Array.of(1);
    expect(sender.send(previous)).toBe(true);
    await Promise.resolve();
    const part = new Uint8Array(size);
    for (let i = 0; i < count - 1; i++) sender.send(part);
    expect(sender.send(part)).toBe(false);
    expect(sender.send(Uint8Array.of(2))).toBe(false);
    await Promise.resolve();
    drain();
    expect(frames).toEqual([previous]);
    expect(sender.send(Uint8Array.of(3))).toBe(true);
    await Promise.resolve();
    expect(frames).toEqual([previous, Uint8Array.of(3)]);
    expect(lost).not.toHaveBeenCalled();
  },
);

it("drops unsent input on revoke even with queued callbacks", async () => {
  const { sender, dc, frames, drain } = setup();
  dc.bufferedAmount = 512 * 1024;
  sender.send(Uint8Array.of(1));
  await Promise.resolve();
  const pending = dc.onbufferedamountlow;
  sender.send(Uint8Array.of(2));
  sender.clear();
  drain();
  pending?.();
  await Promise.resolve();
  expect(dc.onbufferedamountlow).toBeNull();
  expect(sender.send(Uint8Array.of(3))).toBe(false);
  expect(frames).toEqual([]);
});
