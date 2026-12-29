import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MAX_FRAME_BYTES, MAX_INPUT_BYTES } from "@termlatch/protocol";
import { alive, launchAgent, type Agent } from "./support/agent.ts";
import { connect, waitUntil, type Client } from "./support/client.ts";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function frameOf(epoch: number, text: string): Uint8Array {
  const body = new TextEncoder().encode(text);
  const frame = new Uint8Array(4 + body.length);
  new DataView(frame.buffer).setUint32(0, epoch);
  frame.set(body, 4);
  return frame;
}

async function session(mode: "view" | "type") {
  const agent = await launchAgent();
  const client = connect(agent);
  expect(await client.opened).toBe(true);
  client.hello(agent.token);
  await agent.approve(mode);
  const grant = await client.grant();
  expect(await waitUntil(() => client.streamedText().includes("ready>"))).toBe(true);
  return { agent, client, grant };
}

async function ends(agent: Agent, client: Client, shells: number[]) {
  await Promise.race([client.closed, sleep(5000)]);
  expect(client.isClosed()).toBe(true);
  await Promise.race([agent.exited, sleep(5000)]);
  expect(agent.hasExited()).toBe(true);
  for (const pid of shells) expect(await waitUntil(() => !alive(pid), 3000)).toBe(true);
}

const created = (agent: Agent, name: string) => existsSync(join(agent.dir, name));

describe("typing control", () => {
  it("lets a typer run a command, which proves the checks below can fail", async () => {
    const { agent, client, grant } = await session("type");
    client.sendInput(grant.epoch, "echo control > control.txt\r");
    expect(await waitUntil(() => created(agent, "control.txt"))).toBe(true);
    client.resize(grant.epoch, 100, 30);
    expect(
      await waitUntil(() =>
        client.frames.texts.some((m) => (m as { t: string }).t === "size"),
      ),
    ).toBe(true);
  });

  it("gives a viewer the output but ignores its input and resizes", async () => {
    const { agent, client, grant } = await session("view");
    expect(grant.mode).toBe("view");
    const shells = agent.shellPids();
    client.sendInput(grant.epoch, "echo viewer > viewer.txt\r");
    client.sendInput(grant.epoch, "\u0003");
    client.resize(grant.epoch, 100, 30);
    client.sendText({ t: "pong", epoch: grant.epoch, id: 1 });
    await sleep(1000);
    expect(created(agent, "viewer.txt")).toBe(false);
    expect(client.frames.texts.filter((m) => (m as { t: string }).t === "size")).toEqual(
      [],
    );
    expect(client.streamedText()).not.toContain("viewer");
    expect(client.isClosed()).toBe(false);
    expect(agent.shellPids()).toEqual(shells);
  });

  it("ignores input, resizes and acknowledgements from another epoch without ending the session", async () => {
    const { agent, client, grant } = await session("type");
    for (const epoch of [
      grant.epoch === 1 ? 2 : grant.epoch - 1,
      grant.epoch === 0xffffffff ? 1 : grant.epoch + 1,
      1 + (grant.epoch % 7),
    ]) {
      if (epoch === grant.epoch) continue;
      client.sendInput(epoch, `echo old > old-${epoch}.txt\r`);
      client.resize(epoch, 40, 10);
      client.ack(epoch, 1_000_000);
    }
    await sleep(1000);
    expect(client.frames.texts.filter((m) => (m as { t: string }).t === "size")).toEqual(
      [],
    );
    expect(client.isClosed()).toBe(false);
    client.sendInput(grant.epoch, "echo current > current.txt\r");
    expect(await waitUntil(() => created(agent, "current.txt"))).toBe(true);
    const stale = readdirSync(agent.dir).filter((n) => n.startsWith("old-"));
    expect(stale).toEqual([]);
  });
});

describe("bad frames end the session and the shell", () => {
  const text = (value: unknown) => (c: Client) => c.sendText(value);
  const raw = (value: string | Uint8Array) => (c: Client) => c.sendRaw(value);
  const withEpoch = (build: (epoch: number) => unknown) => (c: Client, epoch: number) =>
    c.sendText(build(epoch));

  const cases: [string, (c: Client, epoch: number) => void][] = [
    ["text that is not JSON", raw("not json")],
    ["an unknown message type", text({ t: "exec", cmd: "id" })],
    [
      "a message with an extra field",
      withEpoch((epoch) => ({ t: "resize", epoch, cols: 80, rows: 24, extra: 1 })),
    ],
    ["a second hello", (c) => c.hello("A".repeat(43))],
    [
      "a resize with zero columns",
      withEpoch((epoch) => ({ t: "resize", epoch, cols: 0, rows: 24 })),
    ],
    [
      "a resize with 1001 rows",
      withEpoch((epoch) => ({ t: "resize", epoch, cols: 80, rows: 1001 })),
    ],
    [
      "a resize with fractional columns",
      withEpoch((epoch) => ({ t: "resize", epoch, cols: 80.5, rows: 24 })),
    ],
    ["a negative acknowledgement", withEpoch((epoch) => ({ t: "ack", epoch, seq: -1 }))],
    [
      "an acknowledgement of output that was never sent",
      withEpoch((epoch) => ({ t: "ack", epoch, seq: 1_000_000 })),
    ],
    [
      "a message from the agent, sent by the browser",
      text({ t: "grant", epoch: 1, mode: "type", seq: 0, cols: 80, rows: 24 }),
    ],
    ["a text frame over 16 KiB", raw(" ".repeat(MAX_FRAME_BYTES + 1))],
    [
      "a binary frame over 16 KiB",
      (c, epoch) => c.sendRaw(frameOf(epoch, "x".repeat(MAX_FRAME_BYTES))),
    ],
    ["a binary frame that is only a header", raw(new Uint8Array(4))],
    ["an empty binary frame", raw(new Uint8Array(0))],
    ["a binary frame with epoch zero", raw(new Uint8Array([0, 0, 0, 0, 120]))],
    ["a binary frame of three bytes", raw(new Uint8Array([1, 2, 3]))],
  ];

  it.each(cases)("closes on %s and runs nothing", async (_, send) => {
    const { agent, client, grant } = await session("type");
    const shells = agent.shellPids();
    expect(shells).toHaveLength(1);
    send(client, grant.epoch);
    await ends(agent, client, shells);
    expect(readdir(agent)).toEqual([]);
  });

  it("closes on an oversize binary frame whose payload is a command", async () => {
    const { agent, client, grant } = await session("type");
    const shells = agent.shellPids();
    client.sendRaw(
      frameOf(grant.epoch, "echo big > big.txt\r".padEnd(MAX_FRAME_BYTES, " ")),
    );
    await ends(agent, client, shells);
    expect(created(agent, "big.txt")).toBe(false);
  });

  it("accepts a frame of exactly the largest allowed input", async () => {
    const { agent, client, grant } = await session("type");
    client.sendInput(grant.epoch, "\u0015".repeat(MAX_INPUT_BYTES));
    client.sendInput(grant.epoch, "echo ok > edge.txt\r");
    expect(await waitUntil(() => created(agent, "edge.txt"))).toBe(true);
    expect(client.isClosed()).toBe(false);
  });
});

function readdir(agent: Agent): string[] {
  return readdirSync(agent.dir).filter((n) => n.endsWith(".txt"));
}

describe("the stream", () => {
  it("delivers a very large output byte for byte, in order, in frames of at most 16 KiB", async () => {
    const { client, grant } = await session("type");
    const count = 150_000;
    client.sendInput(grant.epoch, `seq 1 ${count}; echo done-$((6*7))\r`);
    expect(
      await waitUntil(() => client.streamedText().includes("done-42\r\n"), 40_000),
    ).toBe(true);
    for (const frame of client.frames.binary)
      expect(frame.length).toBeLessThanOrEqual(MAX_FRAME_BYTES);
    const text = client.streamedText();
    const first = /\r\n1\r+\n/.exec(text);
    const last = new RegExp(`\\r+\\n${count}\\r+\\ndone-42`).exec(text);
    expect(first).not.toBeNull();
    expect(last).not.toBeNull();
    const lines = text
      .slice(first!.index + 2, last!.index + 2 + String(count).length)
      .split(/\r+\n/);
    expect(lines.join("\n")).toBe(
      Array.from({ length: count }, (_, i) => i + 1).join("\n"),
    );
  });

  it("pauses the shell when the browser does not acknowledge", async () => {
    const agent = await launchAgent();
    const client = connect(agent, {}, `http://${agent.host}`, false);
    await client.opened;
    client.hello(agent.token);
    await agent.approve("type");
    const grant = await client.grant();
    expect(await waitUntil(() => client.streamedText().includes("ready>"))).toBe(true);
    client.sendInput(grant.epoch, "seq 1 3000000; echo late-$((6*7))\r");
    await sleep(3000);
    const received = client.frames.binary.reduce((n, f) => n + f.length, 0);
    await sleep(2000);
    const later = client.frames.binary.reduce((n, f) => n + f.length, 0);
    expect(later).toBe(received);
    expect(received).toBeLessThan(1024 * 1024);
    expect(client.streamedText()).not.toContain("late-42");
  });
});
