import nodeDataChannel from "node-datachannel";
import type { DataChannel, PeerConnection } from "node-datachannel";
import {
  FIXED_TEXT_AGENT,
  FIXED_TEXT_BROWSER,
  FRAME_COUNT,
  FRAME_SIZE,
  frameBytes,
  frameMatches,
} from "./frames.ts";

export interface AgentOptions {
  bindAddress: string | null;
}

export interface AgentOutcome {
  textReceived: boolean;
  framesReceived: number;
  framesInOrder: boolean;
  framesIntact: boolean;
  framesSent: number;
  error: string | null;
}

export class AgentSide {
  readonly outcome: AgentOutcome = {
    textReceived: false,
    framesReceived: 0,
    framesInOrder: true,
    framesIntact: true,
    framesSent: 0,
    error: null,
  };
  readonly done: Promise<void>;
  private resolveDone!: () => void;
  private readonly bindAddress: string | null;
  private pc: PeerConnection;
  private channel: DataChannel | null = null;
  private states: string[] = [];

  constructor(options: AgentOptions) {
    this.done = new Promise((resolve) => (this.resolveDone = resolve));
    const config: ConstructorParameters<typeof nodeDataChannel.PeerConnection>[1] = {
      iceServers: [],
    };
    if (options.bindAddress) config.bindAddress = options.bindAddress;
    this.bindAddress = options.bindAddress;
    this.pc = new nodeDataChannel.PeerConnection("agent", config);
    this.pc.onStateChange((state) => this.states.push(state));
    this.pc.onDataChannel((channel) => this.attach(channel));
  }

  get connectionStates(): string[] {
    return this.states;
  }

  async answer(offerSdp: string): Promise<string> {
    const gathered = new Promise<void>((resolve) => {
      this.pc.onGatheringStateChange((state) => {
        if (state === "complete") resolve();
      });
    });
    const offer = this.bindAddress
      ? offerSdp
          .split("\r\n")
          .filter(
            (line) =>
              !line.startsWith("a=candidate:") || line.split(" ")[4] === this.bindAddress,
          )
          .join("\r\n")
      : offerSdp;
    this.pc.setRemoteDescription(offer, "offer" as never);
    await gathered;
    const description = this.pc.localDescription();
    if (!description) throw new Error("no local description");
    return description.sdp;
  }

  private attach(channel: DataChannel): void {
    this.channel = channel;
    let nextIndex = 0;
    channel.onMessage((message) => {
      if (typeof message === "string") {
        if (message === FIXED_TEXT_BROWSER) {
          this.outcome.textReceived = true;
          channel.sendMessage(FIXED_TEXT_AGENT);
        } else this.outcome.error = "unexpected text";
        return;
      }
      const data = new Uint8Array(message as ArrayBufferLike);
      if (data.length !== FRAME_SIZE) this.outcome.framesIntact = false;
      const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
      const index = data.length >= 4 ? view.getUint32(0) : -1;
      if (index !== nextIndex) this.outcome.framesInOrder = false;
      if (!frameMatches(0, index, data)) this.outcome.framesIntact = false;
      nextIndex = index + 1;
      this.outcome.framesReceived++;
      if (this.outcome.framesReceived === FRAME_COUNT) void this.sendFrames(channel);
    });
    channel.onError((message) => (this.outcome.error = message));
    channel.onClosed(() => this.resolveDone());
  }

  private async sendFrames(channel: DataChannel): Promise<void> {
    for (let index = 0; index < FRAME_COUNT; index++) {
      while (channel.bufferedAmount() > FRAME_SIZE * 8)
        await new Promise((r) => setTimeout(r, 2));
      channel.sendMessageBinary(Buffer.from(frameBytes(1, index)));
      this.outcome.framesSent++;
    }
  }

  close(): void {
    try {
      this.channel?.close();
    } catch {}
    try {
      this.pc.close();
    } catch {}
    this.resolveDone();
  }
}

export function cleanup(): void {
  nodeDataChannel.cleanup();
}
