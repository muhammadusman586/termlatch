import rtc, { type DataChannel, type PeerConnection } from "node-datachannel";
import WebSocket from "ws";
import {
  MAX_FRAME_BYTES,
  PROTOCOL_VERSION as v,
  parseSignal,
  readCheck,
  type Mode,
  type CheckMessage,
} from "@termlatch/protocol";
import { frame, makeLink, hash, open, seal, nonce } from "./wire.ts";
import { fingerprint, matches } from "./dtls.ts";
import { iceSdp } from "./ice.ts";
import { macNetwork, STUN_SERVER } from "./network.ts";
import { approve, readPrompt, type Prompt, type Refusal } from "./approval.ts";

export { returnPeer } from "./return-mac.ts";
export { signingKey, verifier, rotate, digest } from "./transcript.ts";
export { nonce } from "./wire.ts";
export { readPrompt, type Prompt };
export { readReturnPrompt } from "./approval.ts";
export type MacEnd = Refusal | "expired" | "revoked" | "disconnected" | "failed";

type Frame = string | Uint8Array;
type Attach = (
  mode: Mode,
  channel: {
    send(frame: Frame): void;
    close(): void;
    signal: AbortSignal;
    recovery: boolean;
  },
) => (frame: Frame) => void;

export function startMac(
  origin: string,
  showLink: (link: string) => void,
  prompt: Prompt = readPrompt,
  attach?: Attach,
) {
  const network = macNetwork(origin, process.env.TERMLATCH_HOSTED_ORIGIN);
  const ws = new WebSocket(network.signal, {
    ...(network.hosted && { rejectUnauthorized: true }),
    origin,
    maxPayload: MAX_FRAME_BYTES,
    perMessageDeflate: false,
  });
  const r = nonce(),
    a = nonce(),
    key = crypto.getRandomValues(new Uint8Array(32));
  const expires = Date.now() + 300000;
  const controller = new AbortController();
  const { signal } = controller;
  const done = Promise.withResolvers<Mode | undefined>();
  let phase:
    | "registering"
    | "waiting"
    | "checking"
    | "reserved"
    | "ready"
    | "approving"
    | "terminal"
    | "approved" = "registering";
  let forward: ReturnType<Attach> | undefined;
  let pc: PeerConnection | undefined;
  let channel: DataChannel | undefined;
  let approvedMode: Mode | undefined;
  let result: Mode | undefined;
  let approvalDeadline = 0;
  let approvalTimer: ReturnType<typeof setTimeout> | undefined;
  let ending: MacEnd | undefined;
  let closeDeadline: ReturnType<typeof setTimeout> | undefined;
  const timer = setTimeout(
    () =>
      finish(
        phase === "approving"
          ? "timeout"
          : phase === "registering"
            ? "failed"
            : "expired",
      ),
    300000,
  );

  function stop() {
    finish("failed");
  }

  function disconnected() {
    if (closeDeadline) return closePeer();
    if (phase === "approving") return finish("phone-left");
    if (phase === "terminal") return finish("disconnected");
    stop();
  }

  function closePeer() {
    clearTimeout(closeDeadline);
    closeDeadline = undefined;
    const closing = pc;
    pc = undefined;
    channel?.close();
    closing?.close();
    done.resolve(result);
  }

  function finish(reason: MacEnd) {
    if (signal.aborted) return;
    ending = reason;
    forward = undefined;
    controller.abort(reason);
    clearTimeout(timer);
    clearTimeout(approvalTimer);
    key.fill(0);
    ws.close();
    if (reason !== "revoked" || !channel?.isOpen()) return closePeer();
    closeDeadline = setTimeout(closePeer, 500);
    try {
      channel.sendMessage(JSON.stringify({ t: "stopped" } satisfies CheckMessage));
    } catch {
      closePeer();
    }
  }

  function live() {
    return !signal.aborted && ws.readyState === WebSocket.OPEN && Date.now() < expires;
  }

  function connected() {
    return live() && pc?.state() === "connected" && !!channel?.isOpen();
  }

  function send(msg: CheckMessage) {
    if (!connected() || !channel?.sendMessage(JSON.stringify(msg)))
      throw new Error("Channel unavailable");
  }

  function transmit(frame: Frame) {
    if (signal.aborted) return;
    try {
      if (!channel?.isOpen() || channel.bufferedAmount() > 512 * 1024) return stop();
      if (typeof frame === "string") channel.sendMessage(frame);
      else
        channel.sendMessageBinary(
          Buffer.from(frame.buffer, frame.byteOffset, frame.byteLength),
        );
    } catch {
      stop();
    }
  }

  async function receive(data: Frame | ArrayBuffer, b: string, expected: string) {
    if (signal.aborted) return;
    if (phase === "terminal") {
      if (!forward || !channel?.isOpen() || pc?.state() !== "connected") return stop();
      return forward(data instanceof ArrayBuffer ? new Uint8Array(data) : data);
    }
    if (!connected()) return disconnected();
    const msg = readCheck(data);
    if (phase === "approved" && msg?.t === "confirmed") {
      if (Date.now() >= approvalDeadline) return stop();
      result = approvedMode;
      if (!attach || !approvedMode) return stop();
      phase = "terminal";
      clearTimeout(timer);
      clearTimeout(approvalTimer);
      ws.close();
      forward = attach(approvedMode, {
        send: transmit,
        close: stop,
        signal,
        recovery: msg.recovery === true,
      });
      return;
    }
    if (phase !== "ready" || msg?.t !== "ready" || msg.a !== a || msg.b !== b || !pc)
      return stop();
    const actual = pc.remoteFingerprint();
    if (!matches(expected, actual.algorithm, actual.value)) return stop();
    phase = "approving";
    approvalDeadline = Date.now() + 60000;
    approvalTimer = setTimeout(
      () => finish(phase === "approving" ? "timeout" : "failed"),
      60000,
    );
    const mode = await approve(
      prompt,
      signal,
      expires,
      (code) => send({ t: "code", code }),
      connected,
      () => send({ t: "accepted" }),
    );
    if (mode !== "view" && mode !== "type") return finish(mode);
    if (!connected() || phase !== "approving") return stop();
    key.fill(0);
    approvedMode = mode;
    phase = "approved";
    send({ t: "approved", mode, text: "Mac connected" });
  }

  function rejectOffer() {
    phase = "waiting";
    ws.send(frame({ t: "reject" }));
  }

  function reserve(offer: string, sdp: string, b: string, expected: string) {
    const peer = new rtc.PeerConnection("pairing", {
      ...(network.hosted
        ? { iceServers: [STUN_SERVER] }
        : { iceServers: [], bindAddress: "127.0.0.1" }),
      maxMessageSize: MAX_FRAME_BYTES,
    });
    pc = peer;
    peer.onStateChange((state) => {
      if (pc !== peer) return;
      if (state === "closed" || state === "disconnected" || state === "failed")
        disconnected();
    });
    peer.onDataChannel((dc) => {
      if (pc !== peer) return;
      if (
        !live() ||
        phase !== "ready" ||
        channel ||
        dc.getLabel() !== "pairing" ||
        dc.getProtocol() !== ""
      )
        return stop();
      channel = dc;
      dc.onClosed(disconnected);
      dc.onError(disconnected);
      dc.onMessage((data) => {
        void receive(data, b, expected).catch(stop);
      });
    });

    async function answer() {
      if (!live() || phase !== "reserved") return stop();
      const description = peer.localDescription();
      if (!description || !fingerprint(description.sdp)) return stop();
      const local = network.hosted
        ? iceSdp(description.sdp, true, "local")
        : description.sdp;
      if (!local) return stop();
      const body = await seal(key, {
        v,
        r,
        role: "agent",
        kind: "answer",
        a,
        b,
        offerHash: await hash(offer),
        sdp: local,
      });
      if (!live() || phase !== "reserved") return stop();
      phase = "ready";
      ws.send(frame({ t: "answer", body }));
    }

    peer.onGatheringStateChange((state) => {
      if (pc === peer && state === "complete") void answer().catch(stop);
    });
    try {
      peer.setRemoteDescription(sdp, "offer");
      phase = "reserved";
    } catch {
      pc = undefined;
      peer.close();
      rejectOffer();
    }
  }

  async function handle(data: string) {
    if (!live()) return stop();
    const msg = parseSignal(data);
    if (phase === "registering" && msg?.t === "registered") {
      phase = "waiting";
      showLink(makeLink(origin, r, key));
      return;
    }
    if (phase !== "waiting" || msg?.t !== "offer") return stop();
    phase = "checking";
    const offer = await open(key, r, msg.body);
    if (!live() || phase !== "checking") return stop();
    const expected = offer?.kind === "offer" && fingerprint(offer.sdp);
    if (!expected || offer?.kind !== "offer" || offer.a !== a) {
      return rejectOffer();
    }
    const sdp = iceSdp(offer.sdp, network.hosted, "offer");
    if (!sdp) return rejectOffer();
    reserve(offer.sdp, sdp, offer.b, expected);
  }

  function signallingEnded() {
    if (phase !== "terminal") disconnected();
  }
  ws.once("error", signallingEnded);
  ws.once("close", signallingEnded);
  ws.on("message", (raw, binary) => {
    if (phase === "terminal") return;
    if (binary) return stop();
    void handle(raw.toString()).catch(stop);
  });
  ws.once("open", () => {
    void seal(key, {
      v,
      r,
      role: "agent",
      kind: "challenge",
      a,
      ...(network.hosted && { origin }),
    })
      .then((body) => {
        if (live()) ws.send(frame({ t: "register", v, room: r, body }));
      })
      .catch(stop);
  });
  return {
    stop: () => finish(phase === "terminal" ? "revoked" : "stopped"),
    done: done.promise,
    get ending() {
      return ending;
    },
  };
}
