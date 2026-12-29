import { randomInt, timingSafeEqual } from "node:crypto";
import rtc, { type PeerConnection, type DataChannel } from "node-datachannel";
import WebSocket from "ws";
import { base64url } from "jose";
import {
  MAX_FRAME_BYTES,
  parseSignal,
  readReturn,
  returnFrame,
  type ReturnRecord,
} from "@termlatch/protocol";
import { nonce, frame, seal, open } from "./wire.ts";
import {
  description,
  sign,
  transcript,
  verifySignature,
  type Offer,
  type verifier,
} from "./transcript.ts";
import { matches } from "./dtls.ts";
import { iceSdp } from "./ice.ts";
import { macNetwork, STUN_SERVER } from "./network.ts";
import type { Prompt } from "./approval.ts";

type Frame = string | Uint8Array;
type Hooks = {
  eligible(seq: number | null): boolean;
  approved(seq: number | null): void;
  receive(data: Frame): void;
  lost(): void;
  stop(): void;
};
export function returnPeer(
  record: ReturnRecord,
  mac: Awaited<ReturnType<typeof verifier>>,
  phone: Awaited<ReturnType<typeof verifier>>,
  deadline: number,
  prompt: Prompt,
  hooks: Hooks,
) {
  const { origin, r, mode } = record;
  const network = macNetwork(origin, process.env.TERMLATCH_HOSTED_ORIGIN);
  const key = base64url.decode(record.key);
  const a = nonce();
  const ws = new WebSocket(network.signal, {
    origin,
    rejectUnauthorized: true,
    maxPayload: MAX_FRAME_BYTES,
    perMessageDeflate: false,
  });
  const controller = new AbortController();
  let phase:
    | "register"
    | "waiting"
    | "checking"
    | "reserved"
    | "answering"
    | "proof"
    | "verifying"
    | "owner"
    | "terminal"
    | "live"
    | "closed" = "register";
  let pc: PeerConnection | undefined;
  let dc: DataChannel | undefined;
  function valid() {
    return phase !== "closed" && (phase === "live" || Date.now() < deadline);
  }
  function connected() {
    return valid() && pc?.state() === "connected" && !!dc?.isOpen();
  }
  function close(final = false) {
    if (phase === "closed") return;
    const notify = final && ["owner", "terminal", "live"].includes(phase) && dc?.isOpen();
    phase = "closed";
    controller.abort();
    key.fill(0);
    ws.close();
    if (notify) {
      try {
        dc?.sendMessage(JSON.stringify({ t: "stopped" }));
      } catch {
        dc?.close();
      }
    }
    dc?.close();
    pc?.close();
  }
  function fail() {
    if (phase !== "closed") hooks.stop();
  }
  function loss() {
    if (phase === "live") hooks.lost();
    else fail();
  }
  function send(data: Frame) {
    try {
      if (!connected() || !dc || dc.bufferedAmount() > 512 * 1024) return loss();
      if (typeof data === "string") dc.sendMessage(data);
      else
        dc.sendMessageBinary(Buffer.from(data.buffer, data.byteOffset, data.byteLength));
    } catch {
      loss();
    }
  }
  function certificate(expected: string) {
    if (!connected() || !pc) return false;
    const actual = pc.remoteFingerprint();
    return matches(expected, actual.algorithm, actual.value);
  }
  async function receive(
    data: Frame,
    offer: Offer,
    answer: Awaited<ReturnType<typeof description>>,
  ) {
    if (!connected()) return loss();
    if (phase === "terminal" || phase === "live") return hooks.receive(data);
    const proof = readReturn(data);
    if (
      phase !== "proof" ||
      proof?.t !== "return-proof" ||
      !certificate(offer.offer[1]) ||
      !timingSafeEqual(Buffer.from(record.ticket), Buffer.from(proof.ticket))
    )
      return fail();
    phase = "verifying";
    const signed = await transcript(record, a, { kind: "proof", ...offer, answer });
    if (
      !valid() ||
      !(await verifySignature(phone, signed, proof.signature)) ||
      !certificate(offer.offer[1]) ||
      !hooks.eligible(offer.seq) ||
      ws.readyState !== WebSocket.OPEN
    )
      return fail();
    phase = "owner";
    key.fill(0);
    ws.close();
    const code = randomInt(10000).toString().padStart(4, "0");
    const seconds = Math.min(60, Math.ceil((deadline - Date.now()) / 1000));
    if (seconds <= 0) return fail();
    send(returnFrame({ v: 1, t: "return-code", code, seconds }));
    if (!connected()) return fail();
    const entry = await prompt("code", controller.signal);
    if (entry !== code || !certificate(offer.offer[1]) || !hooks.eligible(offer.seq))
      return fail();
    phase = "terminal";
    hooks.approved(offer.seq);
  }
  function reserve(sdp: string, offer: Offer) {
    phase = "reserved";
    const peer = new rtc.PeerConnection("return", {
      ...(network.hosted
        ? { iceServers: [STUN_SERVER] }
        : { iceServers: [], bindAddress: "127.0.0.1" }),
      maxMessageSize: MAX_FRAME_BYTES,
    });
    pc = peer;
    peer.onDataChannel(fail);
    peer.onStateChange((state) => {
      if (["closed", "failed", "disconnected"].includes(state)) loss();
    });
    let answer: Awaited<ReturnType<typeof description>> | undefined;
    async function respond() {
      if (!valid() || phase !== "reserved") return;
      phase = "answering";
      const raw = peer.localDescription()?.sdp;
      const local = raw && iceSdp(raw, network.hosted, "local");
      if (!local) return fail();
      answer = await description(local);
      const bytes = await transcript(record, a, { kind: "answer", ...offer, answer });
      if (!valid()) return fail();
      const signature = await sign(mac, bytes);
      if (!valid()) return fail();
      const body = await seal(key, {
        v: 1,
        r,
        a,
        b: offer.b,
        role: "agent",
        kind: "return-answer",
        sdp: local,
        signature,
      });
      if (!valid() || ws.readyState !== WebSocket.OPEN) return fail();
      phase = "proof";
      ws.send(frame({ t: "answer", body }));
    }
    peer.onGatheringStateChange((state) => {
      if (state === "complete") void respond().catch(fail);
    });
    peer.setRemoteDescription(sdp, "offer");
    dc = peer.createDataChannel("return", { negotiated: true, id: 0, unordered: false });
    dc.onClosed(loss);
    dc.onError(loss);
    dc.onMessage((data) => {
      if (!answer) return fail();
      void receive(
        data instanceof ArrayBuffer ? new Uint8Array(data) : data,
        offer,
        answer,
      ).catch(fail);
    });
  }
  async function handle(raw: string) {
    if (!valid()) return fail();
    const msg = parseSignal(raw);
    if (!msg || JSON.stringify(msg) !== raw) return fail();
    if (phase === "register" && msg?.t === "registered") {
      phase = "waiting";
      return;
    }
    if (phase !== "waiting" || msg?.t !== "offer") return;
    phase = "checking";
    const candidate = await open(key, r, msg.body);
    function reject() {
      if (!valid()) return fail();
      phase = "waiting";
      ws.send(frame({ t: "reject" }));
    }
    if (candidate?.kind !== "return-offer" || candidate.a !== a) return reject();
    const { b, seq } = candidate;
    const sdp = iceSdp(candidate.sdp, network.hosted, "offer");
    if (!sdp || sdp !== candidate.sdp) return reject();
    const offer = { b, seq, offer: await description(candidate.sdp) };
    const bytes = await transcript(record, a, { kind: "offer", ...offer });
    if (!valid() || !(await verifySignature(phone, bytes, candidate.signature)))
      return reject();
    if (!valid() || !hooks.eligible(seq) || ws.readyState !== WebSocket.OPEN)
      return fail();
    reserve(sdp, offer);
  }
  async function register() {
    const bytes = await transcript(record, a, { kind: "challenge" });
    if (!valid()) return fail();
    const signature = await sign(mac, bytes);
    if (!valid()) return fail();
    const body = await seal(key, {
      v: 1,
      r,
      a,
      role: "agent",
      kind: "return-challenge",
      mode,
      signature,
    });
    if (valid()) ws.send(frame({ t: "return-register", v: 1, room: r, body }));
  }
  function signalling() {
    return !["owner", "terminal", "live", "closed"].includes(phase);
  }
  function ended() {
    if (signalling()) fail();
  }
  ws.once("error", ended);
  ws.once("close", ended);
  ws.once("open", () => void register().catch(fail));
  ws.on("message", (raw, binary) => {
    if (!signalling()) return;
    if (binary) return fail();
    void handle(raw.toString()).catch(fail);
  });
  return {
    send,
    close,
    connected,
    activate() {
      if (phase !== "terminal" || !connected()) return false;
      phase = "live";
      return true;
    },
  };
}
