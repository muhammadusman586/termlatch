import {
  MAX_FRAME_BYTES,
  decodeInput,
  parseClientMessage,
  type AgentMessage,
  type Mode,
} from "@termlatch/protocol";
import { journal, type StreamEvent } from "./journal.ts";
import type { Shell, Size } from "./shell.ts";

export interface Channel {
  send(frame: AgentMessage | Uint8Array): void;
  close(): void;
}

const windowBytes = 256 * 1024;
const windowEvents = 512;
const initialSize = { cols: 80, rows: 24 };

export function startSession(
  channel: Channel,
  mode: Mode,
  open: (size: Size) => Shell,
  recoverable = false,
  requireReceipt = false,
) {
  let history = recoverable ? journal() : undefined;
  const shell = open(initialSize);
  let epoch = 0;
  let size = initialSize;
  let seq = 0;
  let acknowledged = 0;
  let shown = initialSize;
  let paused = false;
  let stopped = false;
  let detached = false;
  let awaitingGrant = false;
  let outstanding = 0;
  const pending = new Map<number, StreamEvent>();
  let replay: { through: number; reader?: Generator<StreamEvent> } | undefined;
  const tail: Uint8Array[] = [];

  function discard() {
    stopped = true;
    history = undefined;
    replay = undefined;
    tail.length = 0;
    pending.clear();
  }

  let closing: Promise<void> | undefined;
  function stop() {
    if (stopped) return closing;
    discard();
    closing = shell.stop();
    return closing;
  }

  function abort() {
    stop();
    channel.close();
  }

  function pause() {
    if (paused) return;
    paused = true;
    shell.pause();
  }

  function full() {
    return outstanding >= windowBytes || pending.size >= windowEvents;
  }

  function stream(frame: StreamEvent) {
    pending.set(++seq, frame);
    if (frame instanceof Uint8Array) outstanding += frame.byteLength;
    if (!detached) channel.send(frame);
    if (full()) pause();
  }

  function record(frame: StreamEvent) {
    if (history && !history.append(frame)) {
      history = undefined;
      if (!detached) channel.send({ t: "reload-off" });
    }
    stream(frame);
  }

  function pump() {
    while (replay?.reader && seq < replay.through && !full() && !detached) {
      const next = replay.reader.next();
      if (next.done) return abort();
      stream(next.value);
    }
  }

  function acknowledge(through: number) {
    if (through > seq) return abort();
    if (through < acknowledged) return;
    acknowledged = through;
    for (const [id, event] of pending) {
      if (id > through) break;
      if (event instanceof Uint8Array) outstanding -= event.byteLength;
      else shown = { cols: event.cols, rows: event.rows };
      pending.delete(id);
    }
    if (replay) {
      if (through !== replay.through) return pump();
      replay = undefined;
      grant(mode);
      if (stopped) return;
      if (requireReceipt) {
        awaitingGrant = true;
        return;
      }
    }
    release();
  }

  function release() {
    if (!replay) {
      for (const frame of tail) record(frame);
      tail.length = 0;
    }
    if (paused && outstanding < windowBytes / 2 && pending.size < windowEvents / 2) {
      paused = false;
      shell.resume();
    }
  }

  function receive(frame: string | Uint8Array) {
    if (stopped || detached || awaitingGrant) return;
    if (typeof frame !== "string") {
      const input = decodeInput(frame);
      if (!input) return abort();
      if (!replay && input.epoch === epoch && mode === "type") shell.write(input.data);
      return;
    }
    const message = parseClientMessage(frame);
    if (!message || !("epoch" in message)) return abort();
    if (message.epoch !== epoch) return;
    if (message.t === "leave") return abort();
    if (message.t === "ack") return acknowledge(message.seq);
    if (!replay && message.t === "resize" && mode === "type") {
      if (pending.size >= 2 * windowEvents) return abort();
      const { cols, rows } = message;
      size = { cols, rows };
      shell.resize(size);
      record({ t: "size", cols, rows });
    }
  }

  function grant(next: Mode) {
    if (stopped || (mode === "view" && next === "type")) return;
    mode = next;
    if (detached || replay) return;
    if (epoch === 0xffffffff) return abort();
    channel.send({ t: "grant", mode, epoch: ++epoch, seq, ...size });
  }

  function disableRecovery() {
    recoverable = false;
    history = undefined;
  }

  function detach() {
    if (!recoverable || stopped) return false;
    detached = true;
    if (requireReceipt) pause();
    return true;
  }

  function canResume(from: number | null) {
    return (
      detached &&
      !stopped &&
      epoch < 0xfffffffe &&
      (from === null ? !!history : from === acknowledged)
    );
  }

  function resume(from: number | null) {
    if (!canResume(from)) return false;
    detached = false;
    pause();
    const through = replay?.through ?? seq;
    if (from === null) {
      replay = { through, reader: history!.read() };
      pending.clear();
      outstanding = seq = acknowledged = 0;
      shown = initialSize;
    } else {
      replay ??= { through };
    }
    channel.send({ t: "replay", epoch: ++epoch, seq: acknowledged, through, ...shown });
    if (!history) channel.send({ t: "reload-off" });
    for (const event of pending.values()) channel.send(event);
    pump();
    return true;
  }

  grant(mode);
  shell.onOutput((data) => {
    for (let i = 0; !stopped && i < data.length; i += MAX_FRAME_BYTES) {
      const frame = data.subarray(i, i + MAX_FRAME_BYTES);
      if (!replay && !awaitingGrant) record(frame);
      else if (tail.length < windowBytes / MAX_FRAME_BYTES) tail.push(frame);
      else return abort();
    }
  });
  shell.onExit(({ exitCode, signal }) => {
    if (stopped) return;
    discard();
    channel.send(
      signal ? { t: "exit", code: null, signal } : { t: "exit", code: exitCode },
    );
    channel.close();
  });
  function confirm() {
    if (!awaitingGrant || stopped || detached) return false;
    awaitingGrant = false;
    release();
    return true;
  }
  return { receive, stop, grant, disableRecovery, detach, canResume, resume, confirm };
}
