import {
  decodeInput,
  MAX_FRAME_BYTES,
  MAX_INPUT_BYTES,
  parseClientMessage,
  type AgentMessage,
} from "@termlatch/protocol";
import { beforeEach, describe, expect, it } from "vitest";
import { Session, type Refusal, type State } from "../src/session.js";
import type { TransportEvents } from "../src/transport.js";

const invite = "a".repeat(43);
const bytes = (text: string) => new TextEncoder().encode(text);

let events: TransportEvents;
let sent: (string | Uint8Array)[];
let states: State[];
let screen: string[];
let writes: (() => void)[];
let gaps: number;
let refusals: Refusal[];
let refuses: (data: string | Uint8Array) => boolean;
let closed: boolean;
let session: Session;

const settle = () => new Promise((resolve) => setTimeout(resolve));
const receive = (message: AgentMessage) => events.text(JSON.stringify(message));
const grant = (mode: "view" | "type", epoch = 1, seq = 0) =>
  receive({ t: "grant", epoch, mode, seq, cols: 80, rows: 24 });
const messages = () =>
  sent.filter((item) => typeof item === "string").map(parseClientMessage);
const frames = () => sent.filter((item) => typeof item !== "string").map(decodeInput);
const finishWrite = async () => {
  writes.shift()!();
  await settle();
};

beforeEach(() => {
  sent = [];
  states = [];
  screen = [];
  writes = [];
  gaps = 0;
  refusals = [];
  refuses = () => false;
  closed = false;
  session = new Session({
    invite,
    connect: (given) => {
      events = given;
      return {
        send: (data) => !refuses(data) && sent.push(data) > 0,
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
    onGap: () => (gaps += 1),
    onRefused: (refusal) => refusals.push(refusal),
  });
});

describe("before approval", () => {
  it("says hello once open and waits", () => {
    expect(sent).toEqual([]);
    events.open();
    expect(messages()).toEqual([{ t: "hello", v: 1, method: "loopback", invite }]);
    expect(states).toEqual([{ name: "waiting" }]);
  });

  it("sends no input or resize", () => {
    events.open();
    session.type(bytes("ls"));
    session.resize({ cols: 90, rows: 30 });
    expect(sent).toHaveLength(1);
  });

  it("shows a denial and stays denied when the connection closes", () => {
    events.open();
    receive({ t: "denied" });
    events.close();
    expect(states.at(-1)).toEqual({ name: "denied" });
    expect(closed).toBe(true);
  });

  it("shows a close without a denial as lost", () => {
    events.open();
    events.close();
    expect(states.at(-1)).toEqual({ name: "lost", granted: false, reason: "closed" });
  });

  it.each([
    ["output", () => events.binary(bytes("x"))],
    ["size", () => receive({ t: "size", cols: 1, rows: 1 })],
    ["an unknown message", () => events.text('{"t":"shell"}')],
  ])("disconnects on %s", (_name, act) => {
    events.open();
    act();
    expect(states.at(-1)).toEqual({ name: "lost", granted: false, reason: "invalid" });
    expect(closed).toBe(true);
    expect(screen).toEqual([]);
  });
});

describe("type mode", () => {
  beforeEach(() => {
    events.open();
    grant("type", 7, 41);
    sent = [];
  });

  it("sends input with the current epoch", () => {
    session.type(bytes("é\u0003"));
    expect(frames()).toEqual([{ epoch: 7, data: bytes("é\u0003") }]);
  });

  it("splits a large paste into ordered full frames", () => {
    const paste = new Uint8Array(MAX_INPUT_BYTES * 2 + 5).map((_, i) => i % 251);
    session.type(paste);
    const parts = frames().map((frame) => frame!.data);
    expect(parts.map((part) => part.length)).toEqual([
      MAX_INPUT_BYTES,
      MAX_INPUT_BYTES,
      5,
    ]);
    expect(Buffer.concat(parts).equals(Buffer.from(paste))).toBe(true);
  });

  it("sends a resize only when the size changes", () => {
    session.resize({ cols: 80, rows: 24 });
    session.resize({ cols: 100, rows: 30 });
    session.resize({ cols: 100, rows: 30 });
    expect(messages()).toEqual([{ t: "resize", epoch: 7, cols: 100, rows: 30 }]);
  });

  it("acks only after the screen has written", async () => {
    events.binary(bytes("a"));
    await settle();
    expect(sent).toEqual([]);
    await finishWrite();
    expect(messages()).toEqual([{ t: "ack", epoch: 7, seq: 42 }]);
  });

  it("joins acks that finish together", async () => {
    events.binary(bytes("a"));
    events.binary(bytes("b"));
    writes.forEach((done) => done());
    await settle();
    expect(messages()).toEqual([{ t: "ack", epoch: 7, seq: 43 }]);
  });

  it("applies a size between the output before and after it", async () => {
    screen = [];
    events.binary(bytes("before"));
    receive({ t: "size", cols: 100, rows: 30 });
    events.binary(bytes("after"));
    expect(screen).toEqual(["before"]);
    await finishWrite();
    expect(screen).toEqual(["before", "100x30", "after"]);
    await finishWrite();
    expect(messages().at(-1)).toEqual({ t: "ack", epoch: 7, seq: 44 });
  });

  it("uses a new epoch at once and stops input when it becomes view only", () => {
    grant("view", 8, 41);
    session.type(bytes("x"));
    session.resize({ cols: 90, rows: 30 });
    receive({ t: "ping", id: 3 });
    expect(frames()).toEqual([]);
    expect(messages()).toEqual([{ t: "pong", epoch: 8, id: 3 }]);
  });

  it.each([7, 6])("refuses epoch %i after epoch 7", (epoch) => {
    grant("type", epoch, 41);
    session.type(bytes("x"));
    expect(states.at(-1)).toEqual({ name: "lost", granted: true, reason: "invalid" });
    expect(sent).toEqual([]);
  });

  it.each([40, 42])("refuses a later grant at %i when 41 was received", (seq) => {
    grant("type", 8, seq);
    session.type(bytes("x"));
    expect(states.at(-1)).toEqual({ name: "lost", granted: true, reason: "invalid" });
    expect(sent).toEqual([]);
  });

  it("repeats the ack in the new epoch, because the agent drops the old one", async () => {
    events.binary(bytes("a"));
    await finishWrite();
    grant("view", 8, 42);
    await settle();
    expect(messages()).toEqual([
      { t: "ack", epoch: 7, seq: 42 },
      { t: "ack", epoch: 8, seq: 42 },
    ]);
  });

  it("acks output from before a grant in the new epoch", async () => {
    events.binary(bytes("a"));
    grant("view", 8, 42);
    await finishWrite();
    expect(messages()).toEqual([{ t: "ack", epoch: 8, seq: 42 }]);
  });

  it.each(["type", "view"] as const)(
    "drops input and replies to output from before a new type grant, from %s",
    async (before) => {
      if (before === "view") grant("view", 8, 41);
      events.binary(bytes("query"));
      grant("type", 9, 42);
      session.type(bytes("old reply"));
      session.resize({ cols: 90, rows: 30 });
      expect(sent).toEqual([]);
      await finishWrite();
      session.type(bytes("new"));
      expect(frames()).toEqual([{ epoch: 9, data: bytes("new") }]);
      expect(states.at(-1)).toEqual({ name: "connected", mode: "type" });
    },
  );

  it("shows a new view grant at once, before earlier output is drawn", () => {
    events.binary(bytes("slow"));
    grant("view", 8, 42);
    expect(states.at(-1)).toEqual({ name: "connected", mode: "view" });
  });

  it("does not allow typing when a view grant overtakes a type grant", async () => {
    events.binary(bytes("slow"));
    grant("type", 8, 42);
    grant("view", 9, 42);
    await finishWrite();
    session.type(bytes("x"));
    expect(frames()).toEqual([]);
    expect(states.at(-1)).toEqual({ name: "connected", mode: "view" });
  });

  it.each([
    ["ended", () => receive({ t: "exit", code: 0 })],
    ["lost", () => events.close()],
    ["left", () => session.leave()],
  ])("stays %s when a waiting type grant is reached", async (name, act) => {
    events.binary(bytes("slow"));
    grant("type", 8, 42);
    act();
    await finishWrite();
    session.type(bytes("x"));
    expect(states.at(-1)!.name).toBe(name);
    expect(frames()).toEqual([]);
  });

  it("asks for its size again after a grant that replaced it", () => {
    session.resize({ cols: 100, rows: 30 });
    grant("type", 8, 41);
    session.resize({ cols: 100, rows: 30 });
    expect(messages().filter((message) => message?.t === "resize")).toEqual([
      { t: "resize", epoch: 7, cols: 100, rows: 30 },
      { t: "resize", epoch: 8, cols: 100, rows: 30 },
    ]);
  });

  it("refuses an oversize output frame", () => {
    events.binary(new Uint8Array(MAX_FRAME_BYTES + 1));
    expect(states.at(-1)).toEqual({ name: "lost", granted: true, reason: "invalid" });
  });

  it("reports a gap", () => {
    receive({ t: "gap" });
    expect(gaps).toBe(1);
    expect(session.live).toBe(true);
  });

  it("stays ended after the connection closes and sends nothing more", () => {
    receive({ t: "exit", code: 3 });
    events.close();
    session.type(bytes("x"));
    expect(states.at(-1)).toEqual({ name: "ended", code: 3, signal: undefined });
    expect(sent).toEqual([]);
  });
});

describe("when the connection refuses to send", () => {
  const paste = new Uint8Array(MAX_INPUT_BYTES * 3);
  const input = (data: string | Uint8Array) => typeof data !== "string";
  const control = (data: string | Uint8Array) => typeof data === "string";

  beforeEach(() => {
    events.open();
    grant("type");
    sent = [];
    states = [];
  });

  it("reports a big paste once, stays connected and types straight after", async () => {
    let parts = 0;
    refuses = (data) => input(data) && ++parts > 1;
    session.type(paste);
    refuses = () => false;
    session.type(bytes("ls"));
    await settle();
    expect(parts).toBe(2);
    expect(refusals).toEqual(["too-big"]);
    expect(frames().at(-1)).toEqual({ epoch: 1, data: bytes("ls") });
    expect(states).toEqual([]);
    expect(closed).toBe(false);
  });

  it("does not call a single key too big", async () => {
    refuses = input;
    session.type(bytes("x"));
    await settle();
    expect(refusals).toEqual(["busy"]);
  });

  it.each([
    ["lost", () => events.close()],
    ["ended", () => receive({ t: "exit", code: 0 })],
    ["left", () => session.leave()],
  ])("says nothing about a paste once the session is %s", async (name, act) => {
    refuses = input;
    session.type(paste);
    act();
    await settle();
    expect(refusals).toEqual([]);
    expect(states.map((state) => state.name)).toEqual([name]);
  });

  it.each([
    [
      "ack",
      async () => {
        events.binary(bytes("a"));
        await finishWrite();
      },
    ],
    ["pong", () => receive({ t: "ping", id: 3 })],
    ["resize", () => session.resize({ cols: 90, rows: 30 })],
  ])("ends as lost on a refused %s", async (_name, act) => {
    refuses = control;
    await act();
    await settle();
    expect(states).toEqual([{ name: "lost", granted: true, reason: "closed" }]);
    expect(closed).toBe(true);
    expect(refusals).toEqual([]);
  });

  it("still shows how the shell ended when the last ack is refused", async () => {
    refuses = control;
    events.binary(bytes("last words"));
    receive({ t: "exit", code: 3 });
    await finishWrite();
    await settle();
    expect(states).toEqual([{ name: "ended", code: 3, signal: undefined }]);
  });
});

describe("leaving", () => {
  it("closes the connection and does not read as lost", () => {
    events.open();
    grant("type");
    sent = [];
    session.leave();
    events.close();
    session.type(bytes("x"));
    expect(states.at(-1)).toEqual({ name: "left" });
    expect(closed).toBe(true);
    expect(sent).toEqual([]);
  });

  it("does nothing before a grant", () => {
    events.open();
    session.leave();
    expect(states.at(-1)).toEqual({ name: "waiting" });
    expect(closed).toBe(false);
  });
});

describe("view mode", () => {
  it("sends acks but no input or resize", async () => {
    events.open();
    grant("view");
    sent = [];
    session.type(bytes("x"));
    session.resize({ cols: 90, rows: 30 });
    events.binary(bytes("a"));
    await finishWrite();
    expect(sent).toHaveLength(1);
    expect(messages()).toEqual([{ t: "ack", epoch: 1, seq: 1 }]);
  });
});
