import { decodeInput, type AgentMessage } from "@termlatch/protocol";
import { beforeEach, describe, expect, it } from "vitest";
import { Pairing, type PairingState } from "../src/pairing.js";
import type { PairingEvents } from "../src/webrtc.js";

const bytes = (text: string) => new TextEncoder().encode(text);
const settle = () => new Promise((resolve) => setTimeout(resolve));

let events: PairingEvents;
let sent: (string | Uint8Array)[];
let states: PairingState[];
let screen: string[];
let writes: (() => void)[];
let closed: boolean;
let refused: boolean;
let refusals: string[];
let pairing: Pairing;

const receive = (message: AgentMessage) => events.text(JSON.stringify(message));
const grant = (mode: "view" | "type", epoch = 1, seq = 0) =>
  receive({ t: "grant", epoch, mode, seq, cols: 80, rows: 24 });
const frames = () => sent.filter((item) => typeof item !== "string").map(decodeInput);

beforeEach(() => {
  sent = [];
  states = [];
  screen = [];
  writes = [];
  closed = false;
  refused = false;
  refusals = [];
  pairing = new Pairing({
    connect: (given) => {
      events = given;
      return {
        send: (data) => !refused && sent.push(data) > 0,
        close: () => (closed = true),
      };
    },
    screen: {
      write: (data, done) => {
        screen.push(new TextDecoder().decode(data));
        writes.push(done);
      },
      resize: ({ cols, rows }) => screen.push(`${cols}x${rows}`),
    },
    onState: (state) => states.push(state),
    onGap: () => {},
    onRefused: (refusal) => refusals.push(refusal),
  });
});

describe("before the grant", () => {
  it("starts connecting and never says the loopback hello", () => {
    expect(pairing.state).toEqual({ name: "connecting" });
    expect(sent).toEqual([]);
  });

  it("shows the code, sends nothing typed and forgets the code once connected", () => {
    events.code("0427");
    pairing.type(bytes("x"));
    pairing.resize({ cols: 90, rows: 30 });
    expect(pairing.state).toEqual({ name: "code", code: "0427" });
    expect(sent).toEqual([]);
    grant("view");
    expect(states).toEqual([
      { name: "code", code: "0427" },
      { name: "connected", mode: "view" },
    ]);
  });

  it.each([
    ["busy", "busy"],
    ["failed", "failed"],
    ["lost", "failed"],
    ["stopped", "failed"],
  ] as const)("ends as it should on %s", (outcome, name) => {
    events.close(outcome);
    expect(states).toEqual([{ name }]);
    expect(pairing.live).toBe(false);
  });

  it("says when the digits match, without giving any access", () => {
    events.accepted();
    expect(states).toEqual([]);
    events.code("0427");
    events.accepted();
    pairing.type(bytes("x"));
    expect(states.at(-1)).toEqual({ name: "accepted" });
    expect(sent).toEqual([]);
    grant("type");
    events.accepted();
    expect(states.at(-1)).toEqual({ name: "connected", mode: "type" });
  });

  it("fails after a refused code and ignores anything later", () => {
    events.code("0427");
    events.close("failed");
    events.accepted();
    events.code("1111");
    grant("type");
    events.binary(bytes("late"));
    expect(states.map((state) => state.name)).toEqual(["code", "failed"]);
    expect(screen).toEqual([]);
  });

  it.each([
    ["output", () => events.binary(bytes("x"))],
    ["a denial", () => receive({ t: "denied" })],
    ["an unknown message", () => events.text("{}")],
  ])("fails and closes on %s", (_name, act) => {
    act();
    events.close("failed");
    expect(states).toEqual([{ name: "failed" }]);
    expect(closed).toBe(true);
    expect(screen).toEqual([]);
  });
});

describe("after the grant", () => {
  beforeEach(() => {
    events.code("0427");
    grant("type", 3);
    states = [];
    sent = [];
    screen = [];
  });

  it("types in the granted epoch", () => {
    pairing.type(bytes("ls"));
    expect(frames()).toEqual([{ epoch: 3, data: bytes("ls") }]);
  });

  it("is revoked when the Mac says so, with waiting and late output dropped", async () => {
    events.binary(bytes("before"));
    receive({ t: "size", cols: 100, rows: 30 });
    events.binary(bytes("waiting"));
    events.close("stopped");
    events.binary(bytes("late"));
    grant("type", 4, 3);
    writes.forEach((done) => done());
    await settle();
    pairing.type(bytes("x"));
    expect(states).toEqual([{ name: "revoked" }]);
    expect(screen).toEqual(["before"]);
    expect(frames()).toEqual([]);
  });

  it("is lost, not revoked, without a word from the Mac", () => {
    events.close("lost");
    expect(states).toEqual([{ name: "lost", granted: true, reason: "closed" }]);
  });

  it("is lost and closes on unreadable data", () => {
    events.text("{}");
    events.close("stopped");
    expect(states).toEqual([{ name: "lost", granted: true, reason: "invalid" }]);
    expect(closed).toBe(true);
  });

  it("stays ended after the close and still draws the last output", async () => {
    events.binary(bytes("before"));
    receive({ t: "size", cols: 100, rows: 30 });
    events.binary(bytes("last words"));
    receive({ t: "exit", code: 3 });
    events.close("stopped");
    writes.shift()!();
    await settle();
    expect(states).toEqual([{ name: "ended", code: 3, signal: undefined }]);
    expect(screen).toEqual(["before", "100x30", "last words"]);
  });

  it("stays connected and passes on a refused paste", async () => {
    refused = true;
    pairing.type(new Uint8Array(100_000));
    await settle();
    expect(refusals).toEqual(["too-big"]);
    expect(states).toEqual([]);
  });

  it("reads as revoked, not lost, when a refused ack meets the stop", async () => {
    refused = true;
    receive({ t: "ping", id: 1 });
    events.close("stopped");
    await settle();
    expect(states).toEqual([{ name: "revoked" }]);
  });

  it("stays left after the close", () => {
    pairing.leave();
    events.close("lost");
    expect(states).toEqual([{ name: "left" }]);
    expect(closed).toBe(true);
  });
});
