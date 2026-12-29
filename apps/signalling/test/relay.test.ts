import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, expect, it, onTestFinished, vi } from "vitest";
import { WebSocket } from "ws";
import {
  MAX_FRAME_BYTES,
  parseSignal,
  PROTOCOL_VERSION as v,
  type Signal,
} from "@termlatch/protocol";
import { local } from "../local.ts";

let runtime: Awaited<ReturnType<typeof local>>;
beforeAll(async () => {
  runtime = await local();
}, 15000);
afterAll(async () => {
  await runtime?.stop();
});

const id = () => randomBytes(16).toString("base64url");
const challenge = "fixture..nonce.challenge.tag";
const offer = "fixture..nonce.offer.tag";
const answer = "fixture..nonce.answer.tag";

async function connect(
  origin = runtime.origin,
  headers: Record<string, string> = { Origin: origin },
  path = "/signal",
) {
  const socket = new WebSocket(origin + path, { headers });
  const messages: Signal[] = [];
  let invalid = false;
  let opened = false;
  socket.on("error", () => {});
  socket.on("open", () => {
    opened = true;
  });
  socket.on("message", (data, binary) => {
    const msg = !binary && parseSignal(data.toString());
    if (!msg) invalid = true;
    else messages.push(msg);
  });
  onTestFinished(() => socket.terminate());
  const closed = () =>
    vi.waitFor(() => expect(socket.readyState).toBe(WebSocket.CLOSED), {
      interval: 10,
      timeout: 2000,
    });
  await vi.waitFor(
    () => expect(opened || socket.readyState === WebSocket.CLOSED).toBe(true),
    { interval: 10 },
  );
  return {
    socket,
    opened,
    closed,
    send: (frame: Signal) => socket.send(JSON.stringify(frame)),
    async next() {
      await vi.waitFor(() => expect(messages.length).toBeGreaterThan(0), {
        interval: 10,
      });
      return messages.shift();
    },
    async silent() {
      await closed();
      expect(messages.length).toBe(0);
      expect(invalid).toBe(false);
    },
  };
}

async function register(room = id(), origin = runtime.origin, body = challenge) {
  const agent = await connect(origin);
  agent.send({ v, t: "register", room, body });
  expect(await agent.next()).toEqual({ t: "registered" });
  return { agent, room };
}

async function join(room: string, origin = runtime.origin) {
  const peer = await connect(origin);
  peer.send({ v, t: "join", room });
  return peer;
}

async function paired(origin = runtime.origin) {
  const { agent, room } = await register(id(), origin);
  const browser = await join(room, origin);
  expect(await browser.next()).toEqual({ t: "challenge", body: challenge });
  browser.send({ t: "offer", body: offer });
  expect(await agent.next()).toEqual({ t: "offer", body: offer });
  agent.send({ t: "answer", body: answer });
  expect(await browser.next()).toEqual({ t: "answer", body: answer });
  return { agent, browser, room };
}

it("only upgrades the fixed loopback path with the exact origin", async () => {
  const { origin } = runtime;
  expect(new URL(origin).hostname).toBe("127.0.0.1");
  for (const peer of [
    await connect(origin, {}),
    await connect(origin, { Origin: "null" }),
    await connect(origin, { Origin: origin + "/" }),
    await connect(origin, { Origin: "https://example.invalid" }),
    await connect(origin, undefined, "/signal?room=invalid"),
    await connect(origin, undefined, "/elsewhere"),
  ]) {
    expect(peer.opened).toBe(false);
    await peer.silent();
  }
});

it("refuses malformed, oversized, binary and out-of-order first frames", async () => {
  const room = id();
  for (const frame of [
    "{",
    "null",
    Buffer.from("{}"),
    JSON.stringify({ v, t: "join", room: "invalid" }),
    JSON.stringify({ v: 2, t: "join", room }),
    JSON.stringify({ v, t: "join", room, extra: 1 }),
    JSON.stringify({ v, t: "register", room, body: "not-an-envelope" }),
    JSON.stringify({ t: "offer", body: offer }),
    JSON.stringify({
      v,
      t: "register",
      room,
      body: challenge + "a".repeat(MAX_FRAME_BYTES),
    }),
  ]) {
    const peer = await connect();
    peer.socket.send(frame);
    await peer.silent();
  }
  await (await join(room)).silent();
});

it("reserves one browser even with simultaneous arrivals and refuses duplicate registration", async () => {
  const { agent, room } = await register();
  const replay = await connect();
  replay.send({ t: "register", v, room, body: challenge });
  await replay.silent();
  const peers = await Promise.all([join(room), join(room)]);
  const responses = await Promise.all(peers.map((p) => p.next()));
  expect(responses.map((r) => r?.t).sort()).toEqual(["busy", "challenge"]);
  const winner = peers[responses.findIndex((r) => r?.t === "challenge")]!;
  await peers[responses.findIndex((r) => r?.t === "busy")]!.silent();
  winner.send({ t: "offer", body: offer });
  expect(await agent.next()).toEqual({ t: "offer", body: offer });
  agent.send({ t: "answer", body: answer });
  expect(await winner.next()).toEqual({ t: "answer", body: answer });
  const late = await join(room);
  expect(await late.next()).toEqual({ t: "busy" });
  await late.silent();
  winner.send({ t: "offer", body: offer });
  await agent.silent();
  await winner.silent();
});

it("rejects replay after the Mac discards an invalid offer and accepts a fresh one", async () => {
  const { agent, room } = await register();
  const first = await join(room);
  await first.next();
  first.send({ t: "offer", body: offer });
  expect(await agent.next()).toEqual({ t: "offer", body: offer });
  agent.send({ t: "reject" });
  await first.silent();
  const replay = await join(room);
  await replay.next();
  replay.send({ t: "offer", body: offer });
  await replay.silent();
  const fresh = await join(room);
  await fresh.next();
  fresh.send({ t: "offer", body: offer + "2" });
  expect(await agent.next()).toEqual({ t: "offer", body: offer + "2" });
  agent.socket.close();
  await fresh.silent();
});

it("drops invalid browser frames, caps attempts and never forwards garbage", async () => {
  const { room, agent } = await register();
  for (const frame of [
    "{",
    JSON.stringify({ t: "answer", body: answer }),
    Buffer.alloc(1),
    "x".repeat(MAX_FRAME_BYTES + 1),
    JSON.stringify({ t: "offer", body: "bad" }),
  ]) {
    const browser = await join(room);
    await browser.next();
    browser.socket.send(frame);
    await browser.silent();
  }
  await (await join(room)).silent();
  agent.socket.close();
  await agent.silent();
});

it.each(["agent", "browser"] as const)(
  "ends both sides on %s disconnect and rejects late joins",
  async (side) => {
    const peers = await paired();
    peers[side].socket.close();
    await peers.agent.silent();
    await peers.browser.silent();
    await (await join(peers.room)).silent();
    const replay = await connect();
    replay.send({ v, t: "register", room: peers.room, body: challenge });
    await replay.silent();
  },
);

it("expires both sockets even while idle", async () => {
  const short = await local(650);
  try {
    const { agent, browser, room } = await paired(short.origin);
    await agent.silent();
    await browser.silent();
    await (await join(room, short.origin)).silent();
  } finally {
    await short.stop();
  }
}, 15000);

it("keeps concurrent room traffic isolated", async () => {
  const left = await register();
  const right = await register(id(), runtime.origin, challenge + "2");
  const b = await join(right.room);
  const a = await join(left.room);
  expect(await b.next()).toEqual({ t: "challenge", body: challenge + "2" });
  expect(await a.next()).toEqual({ t: "challenge", body: challenge });
  left.agent.socket.close();
  await a.silent();
  b.send({ t: "offer", body: offer });
  expect(await right.agent.next()).toEqual({ t: "offer", body: offer });
  right.agent.socket.close();
  await b.silent();
});

it("enforces socket and room limits before allocation in the local runtime", async () => {
  const isolated = await local();
  try {
    const peers = await Promise.all(
      Array.from({ length: 32 }, () => connect(isolated.origin)),
    );
    expect(peers.every((p) => p.opened)).toBe(true);
    const overflow = await connect(isolated.origin);
    expect(overflow.opened).toBe(false);
    await overflow.silent();
    for (const peer of peers) peer.socket.close();
    await Promise.all(peers.map((peer) => peer.silent()));
    for (let i = 0; i < 12; i++) {
      const { agent } = await register(id(), isolated.origin);
      agent.socket.close();
      await agent.silent();
    }
    const limited = await connect(isolated.origin);
    limited.send({ t: "register", v, room: id(), body: challenge });
    await limited.silent();
  } finally {
    await isolated.stop();
  }
}, 15000);

it("distinguishes an early return join and limits return rooms to eight", async () => {
  const isolated = await local();
  try {
    const early = await connect(isolated.origin);
    const room = id();
    early.send({ v, t: "return-join", room });
    expect(await early.next()).toEqual({ t: "early" });
    await early.closed();
    for (let i = 0; i < 9; i++) {
      const agent = await connect(isolated.origin);
      agent.send({
        v,
        t: "return-register",
        room: i === 0 ? room : id(),
        body: challenge,
      });
      if (i === 8) await agent.silent();
      else expect(await agent.next()).toEqual({ t: "registered" });
    }
  } finally {
    await isolated.stop();
  }
}, 15000);
