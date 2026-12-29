import { parseSignal, type Signal } from "@termlatch/protocol";
import { lifetime } from "./limits.js";

export interface Peer {
  send(frame: Signal): void;
  close(): void;
}

export class RoomState {
  private agent: Peer | undefined;
  private browser: Peer | undefined;
  private challenge: string | undefined;
  private expiry: ReturnType<typeof setTimeout> | undefined;
  private waiting: ReturnType<typeof setTimeout> | undefined;
  private expires = 0;
  private ended = false;
  private offered = false;
  private reserved = false;
  private attempts = 0;
  private seen = new Set<string>();

  constructor(private readonly onEnd?: () => void) {}

  register(agent: Peer, ttl = lifetime, returning = false) {
    if (returning) ttl = Math.min(ttl, 60000);
    if (this.agent || this.ended) return false;
    this.agent = agent;
    this.expires = Date.now() + ttl;
    this.expiry = setTimeout(() => this.end(), ttl);
    return true;
  }

  join(peer: Peer) {
    if (!this.live() || !this.challenge) return false;
    if (this.browser) {
      peer.send({ t: "busy" });
      return false;
    }
    if (++this.attempts > 5) return false;
    this.browser = peer;
    this.waiting = setTimeout(() => this.release(), 30_000);
    peer.send({ t: "challenge", body: this.challenge });
    return true;
  }

  private live() {
    if (!this.agent || this.ended) return false;
    if (Date.now() >= this.expires) this.end();
    return !this.ended;
  }

  private release() {
    if (this.waiting !== undefined) clearTimeout(this.waiting);
    const peer = this.browser;
    this.browser = undefined;
    this.offered = false;
    peer?.close();
  }

  receive(peer: Peer, data: unknown) {
    if (!this.live()) return;
    const msg = parseSignal(data);
    if (peer === this.agent) {
      if (!this.challenge && msg?.t === "challenge") {
        this.challenge = msg.body;
        peer.send({ t: "registered" });
        return;
      }
      if (this.offered && !this.reserved && this.browser) {
        if (msg?.t === "reject") return this.release();
        if (
          msg?.t === "answer" &&
          !this.seen.has(msg.body) &&
          this.challenge !== msg.body
        ) {
          this.reserved = true;
          this.browser.send(msg);
          return;
        }
      }
      return this.end();
    }
    if (peer !== this.browser) return;
    if (this.offered) return this.end();
    if (msg?.t !== "offer" || this.seen.has(msg.body) || msg.body === this.challenge)
      return this.release();
    if (this.waiting !== undefined) clearTimeout(this.waiting);
    this.seen.add(msg.body);
    this.offered = true;
    this.agent?.send(msg);
  }

  disconnect(peer: Peer) {
    if (peer === this.agent || (peer === this.browser && this.offered)) this.end();
    else if (peer === this.browser) this.release();
  }

  end() {
    if (this.ended) return;
    this.ended = true;
    if (this.expiry !== undefined) clearTimeout(this.expiry);
    this.onEnd?.();
    this.challenge = undefined;
    this.seen.clear();
    this.release();
    this.agent?.close();
    this.agent = undefined;
  }
}
