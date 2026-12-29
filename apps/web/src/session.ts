import {
  encodeInput,
  MAX_FRAME_BYTES,
  MAX_INPUT_BYTES,
  parseAgentMessage,
  PROTOCOL_VERSION,
  type AgentMessage,
  type ClientMessage,
  type Mode,
} from "@termlatch/protocol";
import { comeBack, type Failure } from "./comeback.js";
import { RECOVERY_MS, type Recovery } from "./recovery.js";
import type { Connect, Transport, TransportEvents } from "./transport.js";

export type Size = { cols: number; rows: number };

export interface Screen {
  write(data: Uint8Array, done: () => void): void;
  resize(size: Size): void;
}

export type State =
  | { name: "connecting" }
  | { name: "waiting" }
  | { name: "denied" }
  | { name: "connected"; mode: Mode }
  | { name: "returning" }
  | { name: "gone"; reason: Failure }
  | { name: "left" }
  | { name: "ended"; code: number | null; signal?: number | undefined }
  | { name: "lost"; granted: boolean; reason: "closed" | "invalid" };

type Step =
  { seq: number; data: Uint8Array } | { seq?: number; size: Size; done?: () => void };

export type Refusal = "too-big" | "busy";

export type SessionOptions = {
  connect: Connect;
  invite?: string;
  screen: Screen;
  onState(state: State): void;
  onGap(): void;
  onRefused(refusal: Refusal): void;
  recovery?: Recovery;
  leaving?(): boolean;
  onFresh?(): Screen;
  onReloadOff?(): void;
};

type Phase = "hello" | "returning" | "replay" | "open";

export class Session {
  readonly #options: SessionOptions;
  readonly #recovery: Recovery | undefined;
  #transport!: Transport;
  #screen: Screen;
  #steps: Step[] = [];
  #phase: Phase = "hello";
  #turn = 0;
  #cursor: number | null = null;
  #through = 0;
  #until: number | undefined;
  #state: State = { name: "connecting" };
  #epoch = 0;
  #typing = false;
  #received = 0;
  #shown = 0;
  #acked = 0;
  #writing = 0;
  #requested: Size = { cols: 0, rows: 0 };

  constructor(options: SessionOptions) {
    this.#options = options;
    this.#recovery = options.recovery;
    this.#screen = options.screen;
    if (this.#recovery?.ticket) {
      this.#state = { name: "returning" };
      this.#comeBack();
    } else this.#transport = options.connect(this.#events());
  }

  get live(): boolean {
    return ["connecting", "waiting", "returning", "connected"].includes(this.#state.name);
  }

  type(data: Uint8Array): void {
    if (!this.#canType()) return;
    for (let start = 0; start < data.byteLength; start += MAX_INPUT_BYTES) {
      const part = data.subarray(start, start + MAX_INPUT_BYTES);
      if (this.#transport.send(encodeInput(this.#epoch, part))) continue;
      const refusal = data.byteLength > MAX_INPUT_BYTES ? "too-big" : "busy";
      return this.#ifStillLive(() => this.#options.onRefused(refusal));
    }
  }

  resize({ cols, rows }: Size): void {
    if (!this.#canType()) return;
    if (cols === this.#requested.cols && rows === this.#requested.rows) return;
    this.#requested = { cols, rows };
    this.#send({ t: "resize", epoch: this.#epoch, cols, rows });
  }

  leave(): void {
    if (this.#state.name !== "connected") return;
    this.#sayLeave();
    this.#change({ name: "left" });
    this.#transport.close();
  }

  #events(): TransportEvents {
    const turn = ++this.#turn;
    const current = (act: () => void) => {
      if (turn === this.#turn) act();
    };
    return {
      open: () => current(() => void this.#open()),
      text: (message) => current(() => this.#text(message)),
      binary: (data) => current(() => this.#output(data)),
      close: () => current(() => this.#closed()),
    };
  }

  #closed(): void {
    if (!this.live) return;
    if (!this.#recovery?.ticket) return this.#lose("closed");
    if (this.#state.name !== "returning") this.#change({ name: "returning" });
    this.#comeBack();
  }

  #comeBack(): void {
    const intact = this.#epoch > 0 && this.#received === this.#acked;
    this.#turn += 1;
    this.#phase = "returning";
    this.#typing = false;
    this.#steps = [];
    this.#until ??= Date.now() + RECOVERY_MS;
    comeBack({
      connect: this.#options.connect,
      recovery: this.#recovery!,
      seq: intact ? this.#acked : null,
      until: this.#until,
      leaving: () => this.#options.leaving?.() ?? false,
      back: (transport, seq) => {
        this.#transport = transport;
        this.#cursor = seq;
        return this.#events();
      },
      fail: (reason) => {
        if (this.#epoch > 0) this.#lose("closed");
        else this.#change({ name: "gone", reason });
      },
    });
  }

  #sayLeave(): void {
    if (this.#recovery?.ticket && this.#epoch > 0) {
      this.#send({ t: "leave", epoch: this.#epoch });
    }
  }

  #canType(): boolean {
    return this.#typing && this.#state.name === "connected";
  }

  #send(message: ClientMessage): void {
    if (this.#transport.send(JSON.stringify(message))) return;
    this.#ifStillLive(() => {
      this.#lose("closed");
      this.#transport.close();
    });
  }

  #ifStillLive(act: () => void): void {
    setTimeout(() => {
      if (this.live) act();
    });
  }

  #change(state: State): void {
    this.#state = state;
    if (!this.live) this.#recovery?.forget();
    this.#options.onState(state);
  }

  #lose(reason: "closed" | "invalid"): void {
    if (this.live) this.#change({ name: "lost", granted: this.#epoch > 0, reason });
  }

  #reject(): void {
    this.#sayLeave();
    this.#lose("invalid");
    this.#transport.close();
  }

  async #open(): Promise<void> {
    const { invite } = this.#options;
    if (invite === undefined) return this.#reject();
    const hello = {
      t: "hello",
      v: PROTOCOL_VERSION,
      method: "loopback",
      invite,
    } as const;
    if (this.#recovery) {
      const resumeKey = await this.#recovery.prepare();
      if (!this.live) return this.#recovery.forget();
      this.#send(resumeKey ? { ...hello, resumeKey } : hello);
    } else this.#send(hello);
    this.#change({ name: "waiting" });
  }

  #text(text: string): void {
    if (!this.live) return;
    const message = parseAgentMessage(text);
    if (!message) return this.#reject();
    if (message.t === "grant") return this.#grant(message);
    if (message.t === "denied" && this.#phase === "hello") {
      this.#change({ name: "denied" });
      return this.#transport.close();
    }
    if (message.t === "replay") return this.#replay(message);
    if (!this.#ready) return this.#reject();
    this.#control(message);
  }

  get #ready(): boolean {
    return this.#phase === "open" || this.#phase === "replay";
  }

  #replay({ epoch, seq, through, cols, rows }: AgentMessage & { t: "replay" }): void {
    if (
      this.#phase !== "returning" ||
      epoch <= this.#epoch ||
      seq !== (this.#cursor ?? 0) ||
      through < seq
    ) {
      return this.#reject();
    }
    if (this.#cursor === null) {
      this.#screen = this.#options.onFresh?.() ?? this.#screen;
      this.#writing = 0;
    }
    this.#phase = "replay";
    this.#epoch = epoch;
    this.#through = through;
    this.#received = seq;
    this.#acked = -1;
    this.#add({ seq, size: { cols, rows } });
  }

  #mayGrant(epoch: number, seq: number): boolean {
    if (epoch <= this.#epoch) return false;
    if (this.#phase === "hello") return true;
    if (this.#phase === "replay" && this.#acked !== this.#through) return false;
    return this.#ready && seq === this.#received;
  }

  #grant({ epoch, mode, seq, cols, rows }: AgentMessage & { t: "grant" }): void {
    if (!this.#mayGrant(epoch, seq)) return this.#reject();
    this.#phase = "open";
    this.#until = undefined;
    this.#epoch = epoch;
    this.#typing = false;
    this.#received = seq;
    this.#acked = 0;
    this.#requested = { cols, rows };
    const show = () => this.#change({ name: "connected", mode });
    const allow = () => {
      if (!this.live || this.#epoch !== epoch) return;
      this.#typing = true;
      show();
    };
    const size = { cols, rows };
    this.#add(mode === "type" ? { size, done: allow } : { size });
    if (mode === "view") show();
  }

  #control(message: AgentMessage): void {
    switch (message.t) {
      case "size":
        return this.#add({
          seq: ++this.#received,
          size: { cols: message.cols, rows: message.rows },
        });
      case "ping":
        return this.#send({ t: "pong", epoch: this.#epoch, id: message.id });
      case "ticket":
        if (!this.#recovery) return this.#reject();
        return this.#recovery.keep(message.ticket);
      case "reload-off":
        if (!this.#recovery) return this.#reject();
        return this.#options.onReloadOff?.();
      case "gap":
        return this.#options.onGap();
      case "exit":
        return this.#change({
          name: "ended",
          code: message.code,
          signal: message.signal,
        });
      default:
        return this.#reject();
    }
  }

  #output(data: Uint8Array): void {
    if (!this.live) return;
    if (!this.#ready || data.byteLength > MAX_FRAME_BYTES) return this.#reject();
    this.#add({ seq: ++this.#received, data });
  }

  #add(step: Step): void {
    this.#steps.push(step);
    this.#run();
  }

  #run(): void {
    for (let step = this.#steps[0]; step; step = this.#steps[0]) {
      if ("size" in step && this.#writing > 0) return;
      this.#steps.shift();
      const { seq } = step;
      if ("size" in step) {
        this.#screen.resize(step.size);
        step.done?.();
        this.#finish(seq);
      } else {
        this.#writing += 1;
        const turn = this.#turn;
        this.#screen.write(step.data, () => {
          if (turn !== this.#turn) return;
          this.#writing -= 1;
          this.#finish(seq);
        });
      }
    }
  }

  #finish(seq: number | undefined): void {
    if (seq !== undefined) this.#shown = seq;
    const turn = this.#turn;
    queueMicrotask(() => {
      if (turn !== this.#turn) return;
      this.#run();
      this.#ack();
    });
  }

  #ack(): void {
    if (this.#shown === this.#acked) return;
    this.#acked = this.#shown;
    this.#send({ t: "ack", epoch: this.#epoch, seq: this.#shown });
  }
}
