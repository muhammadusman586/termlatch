import { decodeInput, parseClientMessage, type AgentMessage } from "@termlatch/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Recovery } from "../src/recovery.js";
import { Session, type State } from "../src/session.js";
import type { TransportEvents } from "../src/transport.js";

const bytes = (text: string) => new TextEncoder().encode(text);
const token = (letter: string) => letter.repeat(42) + "A";
const invite = "a".repeat(43);

type Socket = TransportEvents & { sent: (string | Uint8Array)[]; closed: boolean };

let sockets: Socket[];
let states: State[];
let screens: string[][];
let writes: (() => void)[];
let reloadOff: number;
let leaving: boolean;
let recovery: Recovery & { ticket: string | undefined };
let session: Session;

const settle = () => vi.advanceTimersByTimeAsync(0);
const last = () => sockets.at(-1)!;
const receive = (message: AgentMessage, socket = last()) =>
  socket.text(JSON.stringify(message));
const said = (socket = last()) =>
  socket.sent.filter((item) => typeof item === "string").map(parseClientMessage);
const typed = () =>
  sockets.flatMap(({ sent }) =>
    sent.filter((item) => typeof item !== "string").map(decodeInput),
  );
const draw = async () => {
  writes.splice(0).forEach((done) => done());
  await settle();
};
const grant = (epoch: number, seq: number, mode: "view" | "type" = "type") =>
  receive({ t: "grant", epoch, mode, seq, cols: 80, rows: 24 });
const replay = (epoch: number, seq: number, through: number) =>
  receive({ t: "replay", epoch, seq, through, cols: 80, rows: 24 });
const nextTry = () => vi.advanceTimersByTimeAsync(200);
const challenge = async () => {
  last().open();
  receive({ t: "challenge", nonce: token("n") });
  await settle();
};
const comeBack = async (ticket: string) => {
  await challenge();
  receive({ t: "ticket", ticket });
};
const screen = () => {
  const seen: string[] = [];
  screens.push(seen);
  return {
    write: (data: Uint8Array, done: () => void) => {
      seen.push(new TextDecoder().decode(data));
      writes.push(done);
    },
    resize: ({ cols, rows }: { cols: number; rows: number }) =>
      void seen.push(`${cols}x${rows}`),
  };
};

function start(
  ticket?: string,
  found: "ready" | "elsewhere" | "missing" = "ready",
): void {
  recovery = {
    ticket,
    prepare: vi.fn(async () => "B".repeat(87)),
    reopen: vi.fn(async () => found),
    keep: vi.fn((next: string) => void (recovery.ticket = next)),
    sign: vi.fn(async () => "s".repeat(85) + "A"),
    forget: vi.fn(() => void (recovery.ticket = undefined)),
  };
  session = new Session({
    ...(ticket ? {} : { invite }),
    recovery,
    leaving: () => leaving,
    connect: (events) => {
      const socket: Socket = { ...events, sent: [], closed: false };
      sockets.push(socket);
      return {
        send: (data) => socket.sent.push(data) > 0,
        close: () => (socket.closed = true),
      };
    },
    screen: screen(),
    onFresh: screen,
    onState: (state) => states.push(state),
    onGap: () => {},
    onRefused: () => {},
    onReloadOff: () => (reloadOff += 1),
  });
}

async function live(): Promise<void> {
  start();
  last().open();
  await settle();
  grant(1, 0);
  receive({ t: "ticket", ticket: token("a") });
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("location", { origin: "http://127.0.0.1:5000" });
  sockets = [];
  states = [];
  screens = [];
  writes = [];
  reloadOff = 0;
  leaving = false;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the first connection", () => {
  it.each([
    ["B".repeat(87), { resumeKey: "B".repeat(87) }],
    [undefined, {}],
  ])("says hello with the key %s", async (key, extra) => {
    start();
    vi.mocked(recovery.prepare).mockResolvedValue(key);
    last().open();
    await settle();
    expect(said()).toEqual([{ t: "hello", v: 1, method: "loopback", invite, ...extra }]);
  });

  it("is lost at once without a ticket", async () => {
    start();
    last().open();
    await settle();
    grant(1, 0);
    last().close();
    expect(states.at(-1)).toMatchObject({ name: "lost", granted: true });
    expect(recovery.forget).toHaveBeenCalled();
  });

  it("says leave before it closes and forgets the terminal", async () => {
    await live();
    session.leave();
    expect(said().at(-1)).toEqual({ t: "leave", epoch: 1 });
    expect(last().closed).toBe(true);
    expect(recovery.forget).toHaveBeenCalledOnce();
    last().close();
    await vi.advanceTimersByTimeAsync(5000);
    expect(sockets).toHaveLength(1);
  });

  it.each([
    ["exit", () => receive({ t: "exit", code: 0 })],
    ["unreadable data", () => last().text("{}")],
  ])("forgets the terminal on %s", async (_name, act) => {
    await live();
    act();
    expect(recovery.forget).toHaveBeenCalled();
  });

  it("forgets the terminal on a denial", async () => {
    start();
    last().open();
    await settle();
    receive({ t: "denied" });
    expect(recovery.forget).toHaveBeenCalled();
  });

  it("passes on that reloading would lose the terminal", async () => {
    await live();
    receive({ t: "reload-off" });
    expect(reloadOff).toBe(1);
    expect(session.live).toBe(true);
  });
});

describe("a dropped connection", () => {
  beforeEach(live);

  it("carries on from the last ack on the same screen", async () => {
    last().binary(bytes("a"));
    await draw();
    last().close();
    expect(states.at(-1)).toEqual({ name: "returning" });
    session.type(bytes("lost"));
    session.resize({ cols: 90, rows: 30 });
    await settle();
    await challenge();
    expect(said()).toEqual([
      { t: "resume", v: 1, ticket: token("a"), seq: 1 },
      { t: "proof", signature: "s".repeat(85) + "A" },
    ]);
    expect(recovery.sign).toHaveBeenCalledWith("http://127.0.0.1:5000", token("n"), 1);
    receive({ t: "ticket", ticket: token("b") });
    expect(recovery.keep).toHaveBeenLastCalledWith(token("b"));
    replay(2, 1, 2);
    last().binary(bytes("b"));
    session.type(bytes("early"));
    session.resize({ cols: 90, rows: 30 });
    await draw();
    expect(said().at(-1)).toEqual({ t: "ack", epoch: 2, seq: 2 });
    expect(states.at(-1)).toEqual({ name: "returning" });
    grant(3, 2);
    session.type(bytes("now"));
    expect(typed()).toEqual([{ epoch: 3, data: bytes("now") }]);
    expect(said().some((message) => message?.t === "resize")).toBe(false);
    expect(screens).toEqual([["80x24", "a", "80x24", "b", "80x24"]]);
  });

  it("acks an empty replay", async () => {
    last().close();
    await settle();
    await comeBack(token("b"));
    replay(2, 0, 0);
    await settle();
    expect(said().at(-1)).toEqual({ t: "ack", epoch: 2, seq: 0 });
  });

  it("asks for everything on a fresh screen when output was not acked", async () => {
    last().binary(bytes("half"));
    const old = writes.splice(0);
    last().close();
    await settle();
    await comeBack(token("b"));
    expect(said()[0]).toMatchObject({ t: "resume", seq: null });
    replay(2, 0, 1);
    last().binary(bytes("whole"));
    old.forEach((done) => done());
    await settle();
    expect(said().at(-1)).toEqual({ t: "ack", epoch: 2, seq: 0 });
    await draw();
    expect(said().at(-1)).toEqual({ t: "ack", epoch: 2, seq: 1 });
    expect(screens.at(-1)).toEqual(["80x24", "whole"]);
  });

  it("shares one minute between losses", async () => {
    last().close();
    await settle();
    await comeBack(token("b"));
    await vi.advanceTimersByTimeAsync(40_000);
    last().close();
    await settle();
    last().open();
    await vi.advanceTimersByTimeAsync(19_999);
    expect(states.at(-1)).toEqual({ name: "returning" });
    await vi.advanceTimersByTimeAsync(1);
    expect(states.at(-1)).toMatchObject({ name: "lost" });
  });

  it("has a new minute after a completed return", async () => {
    last().close();
    await settle();
    await comeBack(token("b"));
    await vi.advanceTimersByTimeAsync(40_000);
    replay(2, 0, 0);
    await settle();
    grant(3, 0);
    await draw();
    last().close();
    await settle();
    last().open();
    await vi.advanceTimersByTimeAsync(59_000);
    expect(states.at(-1)).toEqual({ name: "returning" });
  });

  it("does not connect again when the minute ended during the replay", async () => {
    last().close();
    await settle();
    await comeBack(token("b"));
    replay(2, 0, 1);
    await vi.advanceTimersByTimeAsync(60_000);
    last().close();
    await settle();
    expect(sockets).toHaveLength(2);
    expect(states.at(-1)).toMatchObject({ name: "lost" });
  });

  it("keeps its cursor when it is cut off before the proof", async () => {
    last().close();
    await settle();
    last().open();
    last().close();
    await nextTry();
    last().open();
    expect(said()).toEqual([{ t: "resume", v: 1, ticket: token("a"), seq: 0 }]);
  });

  it("tries its cursor again with the same ticket when the history is gone", async () => {
    last().close();
    await settle();
    await challenge();
    last().close();
    await nextTry();
    await challenge();
    expect(said()[0]).toMatchObject({ seq: null });
    receive({ t: "reload-off" });
    expect(recovery.forget).not.toHaveBeenCalled();
    last().close();
    await nextTry();
    await comeBack(token("b"));
    expect(said()[0]).toEqual({ t: "resume", v: 1, ticket: token("a"), seq: 0 });
    replay(2, 0, 0);
    await settle();
    grant(3, 0);
    expect(states.at(-1)).toEqual({ name: "connected", mode: "type" });
  });

  it("comes back to looking only when the Mac changed it meanwhile", async () => {
    last().close();
    await settle();
    await comeBack(token("b"));
    replay(2, 0, 0);
    await settle();
    grant(3, 0, "view");
    session.type(bytes("x"));
    session.resize({ cols: 90, rows: 30 });
    await settle();
    expect(states.at(-1)).toEqual({ name: "connected", mode: "view" });
    expect(typed()).toEqual([]);
    expect(said().some((message) => message?.t === "resize")).toBe(false);
  });

  it("falls back to everything when the Mac refuses the cursor", async () => {
    last().close();
    await settle();
    await challenge();
    last().close();
    await nextTry();
    await challenge();
    expect(said()[0]).toMatchObject({ t: "resume", ticket: token("a"), seq: null });
  });

  it("starts over with the new ticket when it drops during the replay", async () => {
    last().close();
    await settle();
    await comeBack(token("b"));
    replay(2, 0, 2);
    last().binary(bytes("a"));
    last().close();
    await settle();
    last().open();
    expect(said()).toEqual([{ t: "resume", v: 1, ticket: token("b"), seq: null }]);
    expect(
      states.map(({ name }) => name).filter((name) => name === "returning"),
    ).toHaveLength(1);
  });

  it("is lost after three refusals", async () => {
    last().close();
    await settle();
    for (let i = 0; i < 3; i += 1) {
      last().open();
      last().close();
      await nextTry();
    }
    expect(states.at(-1)).toEqual({ name: "lost", granted: true, reason: "closed" });
    expect(recovery.forget).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(5000);
    expect(sockets).toHaveLength(4);
  });

  it("is lost two seconds after the Mac cannot be reached", async () => {
    last().close();
    await settle();
    for (let i = 0; i < 3; i += 1) {
      last().close();
      await nextTry();
    }
    await vi.advanceTimersByTimeAsync(1300);
    expect(states.at(-1)).toEqual({ name: "returning" });
    await vi.advanceTimersByTimeAsync(200);
    expect(states.at(-1)).toMatchObject({ name: "lost" });
  });

  it("does not use the ticket while the page is going away", async () => {
    leaving = true;
    last().close();
    await vi.advanceTimersByTimeAsync(2500);
    expect(sockets).toHaveLength(1);
    expect(states.at(-1)).toEqual({ name: "returning" });
    leaving = false;
    await nextTry();
    expect(sockets).toHaveLength(2);
  });

  it("ignores the old connection once it dropped", async () => {
    const [old] = sockets;
    old!.close();
    old!.binary(bytes("late"));
    old!.text("{}");
    old!.close();
    await settle();
    expect(sockets).toHaveLength(2);
    expect(states.at(-1)).toEqual({ name: "returning" });
    expect(screens).toEqual([["80x24"]]);
  });

  it.each([
    ["output before the replay", () => last().binary(bytes("x"))],
    ["a grant before the replay", () => grant(2, 0)],
    ["an old epoch", () => replay(1, 0, 0)],
    ["another cursor", () => replay(2, 1, 1)],
    ["an end before the start", () => replay(2, 0, -1)],
    [
      "a grant before the ack",
      () => {
        replay(2, 0, 1);
        last().binary(bytes("x"));
        grant(3, 1);
      },
    ],
    [
      "a second replay",
      () => {
        replay(2, 0, 0);
        replay(3, 0, 0);
      },
    ],
  ])("disconnects on %s and sends nothing typed", async (_name, act) => {
    last().close();
    await settle();
    await comeBack(token("b"));
    act();
    session.type(bytes("x"));
    expect(states.at(-1)).toEqual({ name: "lost", granted: true, reason: "invalid" });
    expect(last().closed).toBe(true);
    expect(typed()).toEqual([]);
  });
});

describe("a reloaded page", () => {
  beforeEach(async () => {
    start(token("a"));
    await settle();
  });

  it("asks for everything and types only after the grant", async () => {
    await comeBack(token("b"));
    expect(said()[0]).toEqual({ t: "resume", v: 1, ticket: token("a"), seq: null });
    replay(4, 0, 1);
    last().binary(bytes("\u001b[6n"));
    session.type(bytes("\u001b[1;1R"));
    await draw();
    grant(5, 1);
    expect(states).toEqual([{ name: "connected", mode: "type" }]);
    expect(typed()).toEqual([]);
  });

  it("stays read-only when the Mac allowed looking only", async () => {
    await comeBack(token("b"));
    replay(4, 0, 0);
    await settle();
    grant(5, 0, "view");
    session.type(bytes("x"));
    expect(states).toEqual([{ name: "connected", mode: "view" }]);
    expect(typed()).toEqual([]);
  });

  it("explains that there was too much to bring back", async () => {
    await challenge();
    receive({ t: "reload-off" });
    expect(states).toEqual([{ name: "gone", reason: "too-much" }]);
    expect(recovery.forget).toHaveBeenCalledOnce();
  });

  it.each([
    ["a ticket before the challenge", () => receive({ t: "ticket", ticket: token("b") })],
    ["output before the challenge", () => last().binary(bytes("x"))],
  ])("gives up on %s", async (_name, act) => {
    last().open();
    act();
    expect(states).toEqual([{ name: "gone", reason: "refused" }]);
    expect(last().closed).toBe(true);
    expect(recovery.keep).not.toHaveBeenCalled();
  });

  it("gives up after a minute of silence", async () => {
    last().open();
    await vi.advanceTimersByTimeAsync(59_999);
    expect(states).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(states).toEqual([{ name: "gone", reason: "refused" }]);
  });
});

it.each([
  ["elsewhere", "elsewhere"],
  ["missing", "refused"],
] as const)("does not connect when the key is %s", async (found, reason) => {
  start(token("a"), found);
  await settle();
  expect(sockets).toEqual([]);
  expect(states).toEqual([{ name: "gone", reason }]);
});
