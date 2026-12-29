import { request } from "node:http";
import { connect as tcp } from "node:net";
import { encodeInput } from "@termlatch/protocol";
import { onTestFinished } from "vitest";
import { WebSocket } from "ws";
import type { Agent } from "./agent.ts";

export interface Frames {
  texts: unknown[];
  binary: Buffer[];
}

export interface Client {
  ws: WebSocket;
  frames: Frames;
  closed: Promise<number>;
  opened: Promise<boolean>;
  closedAt(): number | null;
  isClosed(): boolean;
  hello(token: string): void;
  sendText(value: unknown): void;
  sendRaw(data: string | Uint8Array): void;
  sendInput(epoch: number, text: string): void;
  ack(epoch: number, seq: number): void;
  resize(epoch: number, cols: number, rows: number): void;
  grant(): Promise<{ epoch: number; mode: string; seq: number }>;
  streamedText(): string;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function connect(
  agent: Agent,
  headers: Record<string, string> = {},
  origin: string | null = `http://${agent.host}`,
  autoAck = true,
): Client {
  const sent = { Origin: origin ?? undefined, ...headers };
  const ws = new WebSocket(`ws://${agent.host}/terminal`, {
    headers: Object.fromEntries(
      Object.entries(sent).filter(([, v]) => v !== undefined),
    ) as Record<string, string>,
    perMessageDeflate: false,
  });
  const frames: Frames = { texts: [], binary: [] };
  let closedAt: number | null = null;
  let granted: { epoch: number; mode: string; seq: number } | null = null;
  let events = 0;
  const started = Date.now();
  const opened = new Promise<boolean>((resolve) => {
    ws.once("open", () => resolve(true));
    ws.once("error", () => resolve(false));
    ws.once("close", () => resolve(false));
  });
  ws.on("error", () => void 0);
  const closed = new Promise<number>((resolve) =>
    ws.once("close", (code) => {
      closedAt = Date.now() - started;
      resolve(code);
    }),
  );
  ws.on("message", (data, isBinary) => {
    const buffer = data as Buffer;
    if (isBinary) {
      frames.binary.push(buffer);
      events++;
      if (granted && autoAck && events % 4 === 0)
        client.ack(granted.epoch, granted.seq + events);
      return;
    }
    const message = JSON.parse(buffer.toString("utf8")) as {
      t: string;
      epoch?: number;
      mode?: string;
      seq?: number;
    };
    frames.texts.push(message);
    if (message.t === "grant")
      granted = message as { epoch: number; mode: string; seq: number };
    if (message.t === "size") events++;
  });
  const client: Client = {
    ws,
    frames,
    closed,
    opened,
    closedAt: () => closedAt,
    isClosed: () => ws.readyState === WebSocket.CLOSED,
    hello: (token) =>
      ws.send(JSON.stringify({ t: "hello", v: 1, method: "loopback", invite: token })),
    sendText: (value) => ws.send(JSON.stringify(value)),
    sendRaw: (data) => ws.send(data),
    sendInput: (epoch, text) =>
      ws.send(encodeInput(epoch, new TextEncoder().encode(text))),
    ack: (epoch, seq) => ws.send(JSON.stringify({ t: "ack", epoch, seq })),
    resize: (epoch, cols, rows) =>
      ws.send(JSON.stringify({ t: "resize", epoch, cols, rows })),
    async grant() {
      const end = Date.now() + 10_000;
      while (!granted) {
        if (Date.now() > end || ws.readyState === WebSocket.CLOSED)
          throw new Error("No grant arrived");
        await sleep(20);
      }
      return granted;
    },
    streamedText: () => Buffer.concat(frames.binary).toString("utf8"),
  };
  onTestFinished(() => ws.terminate());
  return client;
}

export async function waitUntil(condition: () => boolean, ms = 8000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (condition()) return true;
    await sleep(20);
  }
  return condition();
}

export interface HttpResult {
  status: number | null;
  error: string | null;
}

export function rawGet(
  port: number,
  path: string,
  headers: Record<string, string | string[]>,
): Promise<HttpResult> {
  return new Promise((resolve) => {
    const req = request(
      { host: "127.0.0.1", port, path, method: "GET", headers, setHost: false },
      (res) => {
        res.resume();
        resolve({ status: res.statusCode ?? null, error: null });
      },
    );
    req.on("error", (error) =>
      resolve({ status: null, error: (error as NodeJS.ErrnoException).code ?? "error" }),
    );
    req.end();
  });
}

export function rawBytes(port: number, text: string): Promise<HttpResult> {
  return new Promise((resolve) => {
    const socket = tcp(port, "127.0.0.1", () => socket.write(text));
    let data = "";
    socket.on("data", (chunk) => (data += chunk.toString("latin1")));
    socket.on("error", (error) =>
      resolve({ status: null, error: (error as NodeJS.ErrnoException).code ?? "error" }),
    );
    socket.on("close", () => {
      const status = /^HTTP\/1\.1 (\d{3})/.exec(data);
      resolve({ status: status ? Number(status[1]) : null, error: null });
    });
    setTimeout(() => socket.destroy(), 2000);
  });
}
