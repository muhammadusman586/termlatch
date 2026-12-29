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
import type { Connect, Transport } from "./transport.js";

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
  | { name: "left" }
  | { name: "ended"; code: number | null; signal?: number | undefined }
  | { name: "lost"; granted: boolean; reason: "closed" | "invalid" };

type Step = { seq?: number } & ({ data: Uint8Array } | { size: Size });

export type SessionOptions = {
  connect: Connect;
  invite: string;
  screen: Screen;
  onState(state: State): void;
  onGap(): void;
};

export class Session {
  readonly #options: SessionOptions;
  readonly #transport: Transport;
  readonly #steps: Step[] = [];
  #state: State = { name: "connecting" };
  #epoch = 0;
  #received = 0;
  #shown = 0;
  #acked = 0;
  #writing = 0;
  #requested: Size = { cols: 0, rows: 0 };

  constructor(options: SessionOptions) {
    this.#options = options;
    this.#transport = options.connect({
      open: () => this.#open(),
      text: (message) => this.#text(message),
      binary: (data) => this.#output(data),
      close: () => this.#lose("closed"),
    });
  }

  get live(): boolean {
    return ["connecting", "waiting", "connected"].includes(this.#state.name);
  }

  type(data: Uint8Array): void {
    if (!this.#canType()) return;
    for (let start = 0; start < data.byteLength; start += MAX_INPUT_BYTES) {
      const part = data.subarray(start, start + MAX_INPUT_BYTES);
      this.#transport.send(encodeInput(this.#epoch, part));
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
    this.#change({ name: "left" });
    this.#transport.close();
  }

  #canType(): boolean {
    return this.#state.name === "connected" && this.#state.mode === "type";
  }

  #send(message: ClientMessage): void {
    this.#transport.send(JSON.stringify(message));
  }

  #change(state: State): void {
    this.#state = state;
    this.#options.onState(state);
  }

  #lose(reason: "closed" | "invalid"): void {
    if (this.live) this.#change({ name: "lost", granted: this.#epoch > 0, reason });
  }

  #reject(): void {
    this.#lose("invalid");
    this.#transport.close();
  }

  #open(): void {
    const { invite } = this.#options;
    this.#send({ t: "hello", v: PROTOCOL_VERSION, method: "loopback", invite });
    this.#change({ name: "waiting" });
  }

  #text(text: string): void {
    if (!this.live) return;
    const message = parseAgentMessage(text);
    if (!message) return this.#reject();
    if (message.t === "grant") return this.#grant(message);
    if (message.t === "denied" && this.#epoch === 0) {
      this.#change({ name: "denied" });
      return this.#transport.close();
    }
    if (this.#epoch === 0) return this.#reject();
    this.#control(message);
  }

  #grant({ epoch, mode, seq, cols, rows }: AgentMessage & { t: "grant" }): void {
    if (epoch <= this.#epoch) return this.#reject();
    this.#epoch = epoch;
    this.#received = seq;
    this.#requested = { cols, rows };
    this.#add({ size: { cols, rows } });
    this.#change({ name: "connected", mode });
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
    if (this.#epoch === 0 || data.byteLength > MAX_FRAME_BYTES) return this.#reject();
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
        this.#options.screen.resize(step.size);
        this.#finish(seq);
      } else {
        this.#writing += 1;
        this.#options.screen.write(step.data, () => {
          this.#writing -= 1;
          this.#finish(seq);
        });
      }
    }
  }

  #finish(seq: number | undefined): void {
    if (seq !== undefined) this.#shown = seq;
    queueMicrotask(() => {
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
