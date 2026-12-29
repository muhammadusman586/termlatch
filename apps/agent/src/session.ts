import {
  MAX_FRAME_BYTES,
  decodeInput,
  parseClientMessage,
  type AgentMessage,
  type Mode,
} from "@termlatch/protocol";
import type { Shell, Size } from "./shell.ts";

export interface Channel {
  send(frame: AgentMessage | Uint8Array): void;
  close(): void;
}

const windowBytes = 256 * 1024;
const windowEvents = 512;
const initialSize = { cols: 80, rows: 24 };

export function startSession(channel: Channel, mode: Mode, open: (size: Size) => Shell) {
  const shell = open(initialSize);
  let epoch = 0;
  let size = initialSize;
  let seq = 0;
  let paused = false;
  let stopped = false;
  let outstanding = 0;
  const pending = new Map<number, number>();

  let closing: Promise<void> | undefined;
  function stop() {
    if (stopped) return closing;
    stopped = true;
    closing = shell.stop();
    return closing;
  }

  function abort() {
    stop();
    channel.close();
  }

  function stream(frame: Uint8Array | Extract<AgentMessage, { t: "size" }>) {
    const bytes = frame instanceof Uint8Array ? frame.byteLength : 0;
    pending.set(++seq, bytes);
    outstanding += bytes;
    channel.send(frame);
    if (!paused && (outstanding >= windowBytes || pending.size >= windowEvents)) {
      paused = true;
      shell.pause();
    }
  }

  function acknowledge(through: number) {
    if (through > seq) return abort();
    for (const [id, bytes] of pending) {
      if (id > through) break;
      outstanding -= bytes;
      pending.delete(id);
    }
    if (paused && outstanding < windowBytes / 2 && pending.size < windowEvents / 2) {
      paused = false;
      shell.resume();
    }
  }

  function receive(frame: string | Uint8Array) {
    if (stopped) return;
    if (typeof frame !== "string") {
      const input = decodeInput(frame);
      if (!input) return abort();
      if (input.epoch === epoch && mode === "type") shell.write(input.data);
      return;
    }
    const message = parseClientMessage(frame);
    if (!message || message.t === "hello") return abort();
    if (message.epoch !== epoch) return;
    if (message.t === "ack") return acknowledge(message.seq);
    if (message.t === "resize" && mode === "type") {
      if (pending.size >= 2 * windowEvents) return abort();
      const { cols, rows } = message;
      size = { cols, rows };
      shell.resize(size);
      stream({ t: "size", cols, rows });
    }
  }

  function grant(next: Mode) {
    if (stopped) return;
    if (epoch === 0xffffffff) return abort();
    mode = next;
    channel.send({ t: "grant", mode, epoch: ++epoch, seq, ...size });
  }

  grant(mode);
  shell.onOutput((data) => {
    for (let i = 0; !stopped && i < data.length; i += MAX_FRAME_BYTES) {
      stream(data.subarray(i, i + MAX_FRAME_BYTES));
    }
  });
  shell.onExit(({ exitCode, signal }) => {
    if (stopped) return;
    stopped = true;
    channel.send(
      signal ? { t: "exit", code: null, signal } : { t: "exit", code: exitCode },
    );
    channel.close();
  });
  return { receive, stop, grant };
}
