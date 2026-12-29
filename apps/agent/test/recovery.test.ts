import { once } from "node:events";
import {
  MAX_FRAME_BYTES,
  parseAgentMessage,
  resumeProof,
  type AgentMessage,
} from "@termlatch/protocol";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { WebSocket } from "ws";
import { serve } from "../src/server.ts";
import { startShell, type Shell } from "../src/shell.ts";

vi.mock("../src/page.ts", () => ({ loadPage: () => vi.fn() }));
vi.mock("../src/shell.ts", () => ({ startShell: vi.fn() }));

afterEach(() => vi.useRealTimers());

async function setup(recovery = true) {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  let output!: Parameters<Shell["onOutput"]>[0];
  const shell = {
    onOutput(fn) {
      output = fn;
    },
    onExit: vi.fn(),
    stop: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    write: vi.fn(),
    resize: vi.fn(),
  } satisfies Shell;
  vi.mocked(startShell).mockReturnValueOnce(shell);
  const finished = Promise.withResolvers<void>();
  const server = await serve("", async () => "view", finished.resolve);
  onTestFinished(server.stop);
  const { origin, host, hash } = new URL(server.link);
  const key = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign", "verify"],
  );
  const resumeKey = Buffer.from(
    await crypto.subtle.exportKey("raw", key.publicKey),
  ).toString("base64url");

  async function connect() {
    const ws = new WebSocket(`ws://${host}/terminal`, { origin });
    const messages: AgentMessage[] = [];
    let seq = 0;
    let changed = Promise.withResolvers<void>();
    const closed = once(ws, "close");
    ws.on("close", () => changed.resolve());
    const overflow = Promise.withResolvers<void>();
    function send(message: object) {
      ws.send(JSON.stringify(message));
    }
    ws.on("message", (raw, binary) => {
      if (binary) {
        send({ t: "ack", epoch: 1, seq: ++seq });
        if (seq === 512) overflow.resolve();
        return;
      }
      const message = parseAgentMessage(raw.toString());
      if (!message) throw Error("Invalid server message");
      messages.push(message);
      changed.resolve();
      changed = Promise.withResolvers<void>();
    });
    await once(ws, "open");
    async function read<T extends AgentMessage["t"]>(type: T) {
      if (!messages.length && ws.readyState !== WebSocket.CLOSED) await changed.promise;
      const message = messages.shift();
      if (message?.t !== type)
        throw Error(`Expected ${type}, got ${message?.t ?? "close"}`);
      return message as Extract<AgentMessage, { t: T }>;
    }
    async function disconnect() {
      ws.close();
      await closed;
    }
    return { ws, messages, send, read, disconnect, closed, overflow: overflow.promise };
  }

  const first = await connect();
  first.send({
    t: "hello",
    v: 1,
    method: "loopback",
    invite: hash.slice(1),
    ...(recovery && { resumeKey }),
  });
  await first.read("grant");
  const ticket = recovery ? (await first.read("ticket")).ticket : "";

  async function prove(token = ticket, seq: number | null = null, wrong = false) {
    const client = await connect();
    client.send({ t: "resume", v: 1, ticket: token, seq });
    const { nonce } = await client.read("challenge");
    const signature = await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      key.privateKey,
      resumeProof(origin, nonce, token, seq),
    );
    client.send({
      t: "proof",
      signature: wrong ? "A".repeat(86) : Buffer.from(signature).toString("base64url"),
    });
    return client;
  }
  async function resume(token = ticket, seq: number | null = null) {
    const client = await prove(token, seq);
    const rotated = await client.read("ticket");
    const replay = await client.read("replay");
    function ack() {
      client.send({ t: "ack", epoch: replay.epoch, seq: replay.through });
    }
    return { ...client, ack, rotated: rotated.ticket };
  }
  return { first, shell, prove, resume, output, ticket, finished: finished.promise };
}

it("stops a stalled replay at the original deadline even after proof", async () => {
  const { first, shell, resume } = await setup();
  await first.disconnect();
  const client = await resume();
  expect(shell.pause).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(61_000);
  expect(shell.stop).toHaveBeenCalledOnce();
  client.ack();
  await Promise.race([client.closed, once(client.ws, "message")]);
  expect(client.messages.map((m) => m.t)).toEqual([]);
  expect(shell.stop).toHaveBeenCalledOnce();
  expect(shell.resume).not.toHaveBeenCalled();
});

it("does not restart the clock on a second loss during replay", async () => {
  const { first, shell, resume } = await setup();
  await first.disconnect();
  const client = await resume();
  await vi.advanceTimersByTimeAsync(40_000);
  await client.disconnect();
  await vi.advanceTimersByTimeAsync(19_999);
  expect(shell.stop).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(shell.stop).toHaveBeenCalledOnce();
});

it("rejects a late final ack even if the deadline callback is delayed", async () => {
  const { first, shell, resume } = await setup();
  await first.disconnect();
  const client = await resume();
  vi.setSystemTime(Date.now() + 60_000);
  client.ack();
  await Promise.race([client.closed, once(client.ws, "message")]);
  expect(shell.stop).toHaveBeenCalledOnce();
  expect(client.messages).toHaveLength(0);
});

it("completes on time and starts a new window only after the grant", async () => {
  const { first, shell, resume } = await setup();
  await first.disconnect();
  const client = await resume();
  await vi.advanceTimersByTimeAsync(59_999);
  client.ack();
  expect((await client.read("grant")).mode).toBe("view");
  await vi.advanceTimersByTimeAsync(60_001);
  await client.disconnect();
  await vi.advanceTimersByTimeAsync(59_000);
  const next = await resume(client.rotated);
  next.ack();
  expect((await next.read("grant")).mode).toBe("view");
  expect(shell.stop).not.toHaveBeenCalled();
});

async function refusedReload() {
  const { first, shell, output, prove, resume, ticket } = await setup();
  const data = Buffer.alloc(MAX_FRAME_BYTES);
  for (let i = 0; i < 512; i++) output(data);
  await first.overflow;
  await first.read("reload-off");
  await first.disconnect();
  const invalid = await prove(ticket, null, true);
  await invalid.closed;
  expect(invalid.messages).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(45_000);
  const stale = await prove(ticket, 511);
  await stale.closed;
  expect(stale.messages).toHaveLength(0);
  const reload = await prove();
  await reload.read("reload-off");
  await reload.closed;
  return { shell, resume, ticket };
}

it("keeps the ticket for an intact screen after refusing an impossible reload", async () => {
  const { shell, resume, ticket } = await refusedReload();
  const intact = await resume(ticket, 512);
  await intact.read("reload-off");
  intact.ack();
  expect(await intact.read("grant")).toMatchObject({ mode: "view", seq: 512 });
  expect(shell.stop).not.toHaveBeenCalled();
});

it("retains the original deadline after refusing stale and unavailable cursors", async () => {
  const { shell } = await refusedReload();
  await vi.advanceTimersByTimeAsync(14_999);
  expect(shell.stop).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(shell.stop).toHaveBeenCalledOnce();
});

it("ends a session without recovery on close", async () => {
  const { first, shell, finished } = await setup(false);
  await first.disconnect();
  await finished;
  expect(shell.stop).toHaveBeenCalledOnce();
});
