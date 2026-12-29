import { describe, expect, it } from "vitest";
import {
  decodeInput,
  encodeInput,
  MAX_FRAME_BYTES,
  MAX_INPUT_BYTES,
  parseAgentMessage,
  parseClientMessage,
} from "../src/index.js";

const invite = "a".repeat(43);

describe("client messages", () => {
  it.each([
    { t: "hello", v: 1, method: "loopback", invite },
    { t: "resize", epoch: 1, cols: 80, rows: 24 },
    { t: "ack", epoch: 1, seq: 0 },
    { t: "pong", epoch: 1, id: 7 },
  ])("accepts $t", (message) => {
    expect(parseClientMessage(JSON.stringify(message))).toEqual(message);
  });

  it.each([
    ["not json", "{"],
    ["null", "null"],
    ["unknown type", '{"t":"exec"}'],
    ["agent message", '{"t":"gap"}'],
    ["extra field", '{"t":"ack","epoch":1,"seq":0,"mode":"type"}'],
    ["zero epoch", '{"t":"ack","epoch":0,"seq":0}'],
    ["zero size", '{"t":"resize","epoch":1,"cols":0,"rows":24}'],
    ["huge size", '{"t":"resize","epoch":1,"cols":1001,"rows":24}'],
    ["other version", JSON.stringify({ t: "hello", v: 2, method: "loopback", invite })],
    ["other method", JSON.stringify({ t: "hello", v: 1, method: "none", invite })],
    ["short invite", '{"t":"hello","v":1,"method":"loopback","invite":"a"}'],
    ["oversize", `{"t":"ack","epoch":1,"seq":0}${" ".repeat(MAX_FRAME_BYTES)}`],
  ])("rejects %s", (_name, text) => {
    expect(parseClientMessage(text)).toBeUndefined();
  });
});

describe("agent messages", () => {
  it.each([
    { t: "grant", epoch: 1, mode: "view", seq: 0, cols: 80, rows: 24 },
    { t: "denied" },
    { t: "size", cols: 100, rows: 30 },
    { t: "ping", id: 1 },
    { t: "gap" },
    { t: "exit", code: null, signal: 9 },
  ])("accepts $t", (message) => {
    expect(parseAgentMessage(JSON.stringify(message))).toEqual(message);
  });

  it("rejects a denial with a reason", () => {
    expect(parseAgentMessage('{"t":"denied","reason":"expired"}')).toBeUndefined();
  });

  it("rejects an unknown mode", () => {
    const grant = { t: "grant", epoch: 1, mode: "admin", seq: 0, cols: 80, rows: 24 };
    expect(parseAgentMessage(JSON.stringify(grant))).toBeUndefined();
  });
});

describe("input frames", () => {
  it("keeps the epoch and exact bytes", () => {
    const data = Uint8Array.from([0, 3, 27, 255]);
    expect(decodeInput(encodeInput(0xffffffff, data))).toEqual({
      epoch: 0xffffffff,
      data,
    });
  });

  it("reads a frame inside a larger buffer", () => {
    const buffer = Uint8Array.from([9, 9, 0, 0, 0, 2, 65, 9]);
    expect(decodeInput(buffer.subarray(2, 7))).toEqual({
      epoch: 2,
      data: Uint8Array.of(65),
    });
  });

  it("accepts the largest input and rejects anything larger", () => {
    const frame = encodeInput(1, new Uint8Array(MAX_INPUT_BYTES));
    expect(frame.byteLength).toBe(MAX_FRAME_BYTES);
    expect(() => encodeInput(1, new Uint8Array(MAX_INPUT_BYTES + 1))).toThrow(RangeError);
    expect(decodeInput(new Uint8Array(MAX_FRAME_BYTES + 1).fill(1))).toBeUndefined();
  });

  it("rejects empty input and a zero epoch", () => {
    expect(decodeInput(Uint8Array.of(0, 0, 0, 1))).toBeUndefined();
    expect(decodeInput(Uint8Array.of(0, 0, 0, 0, 65))).toBeUndefined();
    expect(() => encodeInput(0, Uint8Array.of(65))).toThrow(RangeError);
  });
});

describe("local recovery", () => {
  const token = "A".repeat(43);
  const resume = { t: "resume", v: 1, ticket: token, seq: null };
  it.each([
    { t: "hello", v: 1, method: "loopback", invite, resumeKey: "A".repeat(87) },
    resume,
    { ...resume, seq: 0 },
    { t: "proof", signature: "A".repeat(86) },
    { t: "leave", epoch: 2 },
  ])("accepts $t", (message) => {
    expect(parseClientMessage(JSON.stringify(message))).toEqual(message);
  });
  it.each([
    { ...resume, mode: "type" },
    { ...resume, ticket: "short" },
    { ...resume, seq: -1 },
    { ...resume, v: 2 },
    { t: "proof", signature: "A".repeat(85) },
    { t: "leave", epoch: 0 },
  ])("rejects malformed $t %#", (message) => {
    expect(parseClientMessage(JSON.stringify(message))).toBeUndefined();
  });
  it.each([
    { t: "ticket", ticket: token },
    { t: "challenge", nonce: token },
    { t: "replay", epoch: 2, seq: 0, through: 4, cols: 80, rows: 24 },
    { t: "reload-off" },
  ])("accepts only the agent's $t shape", (message) => {
    expect(parseAgentMessage(JSON.stringify(message))).toEqual(message);
    expect(parseClientMessage(JSON.stringify(message))).toBeUndefined();
    expect(
      parseAgentMessage(JSON.stringify({ ...message, mode: "type" })),
    ).toBeUndefined();
  });
});
