import type { TerminalEnd } from "@termlatch/pairing/browser";
import type { Mode } from "@termlatch/protocol";
import { Session, type Refusal, type Screen, type Size, type State } from "./session.js";
import type { ConnectPairing } from "./webrtc.js";

export type PairingState =
  | { name: "connecting" }
  | { name: "code"; code: string }
  | { name: "accepted" }
  | { name: "connected"; mode: Mode }
  | { name: "busy" }
  | { name: "failed" }
  | { name: "revoked" }
  | { name: "lost"; granted: true; reason: "closed" | "invalid" }
  | { name: "left" }
  | { name: "ended"; code: number | null; signal?: number | undefined };

export type PairingOptions = {
  connect: ConnectPairing;
  screen: Screen;
  onState(state: PairingState): void;
  onGap(): void;
  onRefused(refusal: Refusal): void;
};

export class Pairing {
  readonly #options: PairingOptions;
  readonly #session: Session;
  #state: PairingState = { name: "connecting" };
  #end: TerminalEnd | undefined;

  constructor(options: PairingOptions) {
    this.#options = options;
    const { connect, screen, onGap, onRefused } = options;
    this.#session = new Session({
      connect: (events) =>
        connect({
          code: (code) => this.#code(code),
          accepted: () => this.#accepted(),
          text: events.text,
          binary: events.binary,
          close: (end) => {
            this.#end = end;
            events.close();
          },
        }),
      screen: {
        write: (data, done) => {
          if (!this.#cut) screen.write(data, done);
        },
        resize: (size) => {
          if (!this.#cut) screen.resize(size);
        },
      },
      onState: (state) => this.#change(this.#translate(state)),
      onGap,
      onRefused,
    });
  }

  get state(): PairingState {
    return this.#state;
  }

  get live(): boolean {
    return this.#session.live;
  }

  type(data: Uint8Array): void {
    this.#session.type(data);
  }

  resize(size: Size): void {
    this.#session.resize(size);
  }

  leave(): void {
    this.#session.leave();
  }

  get #cut(): boolean {
    return !this.live && this.#state.name !== "ended";
  }

  #code(code: string): void {
    if (this.#state.name === "connecting") this.#change({ name: "code", code });
  }

  #accepted(): void {
    if (this.#state.name === "code") this.#change({ name: "accepted" });
  }

  #change(state: PairingState): void {
    this.#state = state;
    this.#options.onState(state);
  }

  #translate(state: State): PairingState {
    switch (state.name) {
      case "connecting":
      case "waiting":
        return { name: "connecting" };
      case "denied":
      case "returning":
      case "gone":
        return { name: "failed" };
      case "lost": {
        const { granted, reason } = state;
        if (!granted) return { name: this.#end === "busy" ? "busy" : "failed" };
        if (reason === "closed" && this.#end === "stopped") return { name: "revoked" };
        return { name: "lost", granted, reason };
      }
      default:
        return state;
    }
  }
}
