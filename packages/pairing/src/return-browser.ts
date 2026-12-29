import { base64url } from "jose";
import {
  MAX_FRAME_BYTES,
  parseSignal,
  parseAgentMessage,
  parseClientMessage,
  readReturn,
  readCheck,
  returnFrame,
  type ReturnRecord,
} from "@termlatch/protocol";
import type { TerminalEvents, TerminalEnd } from "./browser.ts";
import { verify } from "./certificate.ts";
import { pageNetwork, STUN_SERVER } from "./network.ts";
import { iceSdp } from "./ice.ts";
import { frame, nonce, seal, open } from "./wire.ts";
import {
  description,
  sign,
  transcript,
  verifier,
  verifySignature,
  type Offer,
} from "./transcript.ts";
import { savedPhone, save, loadKey, forget } from "./phone-store.ts";
import { terminalSender } from "./sender.ts";

export type Screen = { rendered: number; acknowledged: number; pending: boolean };
type ReturnWindow = { id: string; deadline: number; attempts: number; retry: boolean };
let current: ReturnWindow | undefined;
function claim() {
  const saved = savedPhone();
  if (!saved) return;
  if (!current || current.id !== saved.id) {
    current = { id: saved.id, deadline: Date.now() + 60000, attempts: 0, retry: true };
  }
  if (!current.retry) return;
  current.retry = false;
  return { saved, window: current };
}
export function returnTerminal(
  showCode: (code: string, seconds: number) => void,
  events: TerminalEvents,
  screen?: Screen,
) {
  let claimResult: ReturnType<typeof claim>;
  try {
    claimResult = claim();
  } catch {
    claimResult = undefined;
  }
  const attempt = claimResult?.window;
  const deadline = attempt?.deadline ?? 0;
  const seq =
    screen && !screen.pending && screen.rendered === screen.acknowledged
      ? screen.rendered
      : null;
  const done = Promise.withResolvers<TerminalEnd>();
  let phase:
    | "joining"
    | "gathering"
    | "answer"
    | "verifying"
    | "code"
    | "replace"
    | "saving"
    | "replay"
    | "writing"
    | "active"
    | "ended" = "joining";
  let ws: WebSocket | undefined,
    pc: RTCPeerConnection | undefined,
    dc: RTCDataChannel | undefined;
  let sender: ReturnType<typeof terminalSender> | undefined;
  let record: ReturnRecord | undefined;
  let epoch = 0,
    through = 0,
    lastPulse = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const timer = setInterval(() => {
    if (phase === "active" ? Date.now() - lastPulse >= 15000 : Date.now() >= deadline)
      fail();
  }, 1000);
  function live() {
    return phase !== "ended" && (phase === "active" || Date.now() < deadline);
  }
  function end(reason: TerminalEnd) {
    if (phase === "ended") return;
    if (phase === "active" && current === attempt) current = undefined;
    phase = "ended";
    clearInterval(timer);
    clearTimeout(retry);
    sender?.clear();
    sender = undefined;
    ws?.close();
    dc?.close();
    pc?.close();
    if (record && (reason === "closed" || reason === "stopped")) forget(record);
    done.resolve(reason);
    events.close(reason);
  }
  function fail() {
    end(phase === "active" ? "lost" : "failed");
  }
  function send(data: string | Uint8Array<ArrayBuffer>) {
    if (!live()) return false;
    if (phase === "writing" && typeof data === "string") {
      const ack = parseClientMessage(data);
      if (ack?.t !== "ack" || ack.epoch !== epoch || ack.seq > through) return false;
    } else if (
      phase !== "active" ||
      ((!record || record.mode === "view") && typeof data !== "string")
    )
      return false;
    return sender?.send(data) ?? false;
  }
  async function receive(data: unknown, channel: RTCDataChannel) {
    if (!live() || !record || channel.readyState !== "open") return fail();
    if (
      ["code", "replace", "saving", "replay", "writing", "active"].includes(phase) &&
      readCheck(data)?.t === "stopped"
    )
      return end("stopped");
    const msg = readReturn(data);
    if (phase === "code" && msg?.t === "return-code") {
      phase = "replace";
      showCode(msg.code, msg.seconds);
      return;
    }
    if (phase === "replace" && msg?.t === "replace") {
      const next = msg.record;
      if (
        next.id !== record.id ||
        next.generation !== record.generation + 1 ||
        next.mode !== record.mode ||
        next.mac !== record.mac ||
        next.phone !== record.phone ||
        next.r === record.r ||
        next.ticket === record.ticket ||
        next.key === record.key
      )
        return fail();
      phase = "saving";
      const receipt = await save(next, () => live() && channel.readyState === "open");
      if (!live()) return fail();
      record = next;
      channel.send(receipt);
      phase = "replay";
      sender = terminalSender(channel, fail);
      return;
    }
    if (phase === "active" && msg?.t === "pulse") {
      lastPulse = Date.now();
      void loadKey(record.phone).catch(fail);
      channel.send(returnFrame({ v: 1, t: "alive", nonce: msg.nonce }));
      return;
    }
    if (phase !== "replay" && phase !== "writing" && phase !== "active") return fail();
    if (
      data instanceof ArrayBuffer &&
      phase !== "replay" &&
      data.byteLength <= MAX_FRAME_BYTES
    )
      return events.binary(new Uint8Array(data));
    if (typeof data !== "string") return fail();
    const event = parseAgentMessage(data);
    if (!event) return fail();
    if (event.t === "exit") {
      events.text(data);
      return end("stopped");
    }
    if (phase === "replay") {
      if (event.t !== "replay" || event.seq !== (seq ?? 0) || event.through < event.seq)
        return fail();
      epoch = event.epoch;
      through = event.through;
      phase = "writing";
    } else if (event.t === "grant") {
      if (event.epoch <= epoch || (record.mode === "view" && event.mode !== "view"))
        return fail();
      if (phase === "writing") {
        if (event.mode !== record.mode || event.seq !== through) return fail();
        channel.send(
          returnFrame({
            v: 1,
            t: "granted",
            id: record.id,
            generation: record.generation,
            epoch: event.epoch,
          }),
        );
        phase = "active";
        lastPulse = Date.now();
      } else record.mode = event.mode;
      epoch = event.epoch;
    } else if (event.t !== "size" && event.t !== "reload-off") return fail();
    events.text(data);
  }
  async function start() {
    if (!claimResult || !live()) return fail();
    const { saved, window: budget } = claimResult;
    const network = pageNetwork(location.origin);
    const mac = await verifier(saved.mac);
    const phone = await loadKey(saved.phone);
    const key = base64url.decode(saved.key);
    const r = saved.r;
    let a = "";
    let offer: Offer | undefined;
    async function gather(socket: WebSocket) {
      const peer = new RTCPeerConnection({
        iceServers: network.hosted ? [{ urls: STUN_SERVER }] : [],
      });
      pc = peer;
      peer.ondatachannel = fail;
      peer.onconnectionstatechange = () => {
        if (["failed", "closed", "disconnected"].includes(peer.connectionState)) fail();
      };
      const channel = peer.createDataChannel("return", {
        negotiated: true,
        id: 0,
        ordered: true,
      });
      dc = channel;
      channel.binaryType = "arraybuffer";
      channel.onclose = channel.onerror = fail;
      channel.onmessage = (event) => void receive(event.data, channel).catch(fail);
      const complete = new Promise<void>((resolve) => {
        peer.onicegatheringstatechange = () => {
          if (peer.iceGatheringState === "complete") resolve();
        };
      });
      await peer.setLocalDescription(await peer.createOffer());
      await complete;
      const raw = peer.localDescription?.sdp;
      const sdp = raw && iceSdp(raw, network.hosted, "local");
      if (!sdp || !record || !live()) return fail();
      offer = { b: nonce(), seq, offer: await description(sdp) };
      const bytes = await transcript(record, a, { kind: "offer", ...offer });
      if (!live()) return fail();
      const signature = await sign(phone, bytes);
      if (!live()) return fail();
      const body = await seal(key, {
        v: 1,
        r,
        a,
        role: "browser",
        kind: "return-offer",
        b: offer.b,
        seq,
        sdp,
        signature,
      });
      if (!live()) return fail();
      phase = "answer";
      socket.send(frame({ t: "offer", body }));
    }
    async function handle(socket: WebSocket, data: unknown) {
      if (!live() || socket !== ws) return;
      const msg = parseSignal(data);
      if (!msg || JSON.stringify(msg) !== data) return fail();
      if (phase === "joining") {
        if (msg?.t === "busy") return end("busy");
        if (msg?.t === "early" && budget.attempts < 4) {
          ws = undefined;
          socket.close();
          retry = setTimeout(join, 1000 * 2 ** budget.attempts + Math.random() * 500);
          return;
        }
        if (msg?.t !== "challenge") return fail();
        phase = "gathering";
        const challenge = await open(key, r, msg.body);
        if (
          challenge?.kind !== "return-challenge" ||
          (saved.mode === "view" && challenge.mode !== "view")
        )
          return fail();
        record = { ...saved, mode: challenge.mode };
        a = challenge.a;
        if (
          !(await verifySignature(
            mac,
            await transcript(record, a, { kind: "challenge" }),
            challenge.signature,
          )) ||
          !live()
        )
          return fail();
        return gather(socket);
      }
      if (phase !== "answer" || msg?.t !== "answer" || !record || !offer || !pc || !dc)
        return fail();
      phase = "verifying";
      const reply = await open(key, r, msg.body);
      if (reply?.kind !== "return-answer" || reply.a !== a || reply.b !== offer.b)
        return fail();
      const sdp = iceSdp(reply.sdp, network.hosted, "answer");
      if (!sdp || sdp !== reply.sdp) return fail();
      const answer = await description(sdp);
      const full = { ...offer, answer };
      if (
        !(await verifySignature(
          mac,
          await transcript(record, a, { kind: "answer", ...full }),
          reply.signature,
        )) ||
        !live()
      )
        return fail();
      const peer = pc,
        channel = dc,
        pinned = record;
      async function proof() {
        if (!(await verify(peer, answer[1])) || !live()) return fail();
        const bytes = await transcript(pinned, a, { kind: "proof", ...full });
        if (!live()) return fail();
        const signature = await sign(phone, bytes);
        if (!live() || channel.readyState !== "open") return fail();
        phase = "code";
        key.fill(0);
        socket.onclose = socket.onerror = socket.onmessage = null;
        channel.send(
          returnFrame({ v: 1, t: "return-proof", ticket: pinned.ticket, signature }),
        );
      }
      channel.onopen = () => void proof().catch(fail);
      await peer.setRemoteDescription({ type: "answer", sdp });
    }
    function join() {
      if (!live()) return fail();
      budget.attempts++;
      function unavailable() {
        if (phase === "joining" && budget.attempts < 4 && live()) budget.retry = true;
        fail();
      }
      if (!navigator.onLine) return unavailable();
      let opened = false;
      const socket = new WebSocket(network.signal);
      ws = socket;
      socket.onopen = () => {
        opened = true;
        if (socket === ws && live())
          socket.send(frame({ t: "return-join", v: 1, room: r }));
      };
      socket.onmessage = (event) => void handle(socket, event.data).catch(fail);
      socket.onclose = (event) => {
        if (socket !== ws || !live()) return;
        if (!navigator.onLine || (opened && event.code === 1006)) return unavailable();
        fail();
      };
      socket.onerror = () => {
        if (socket === ws && !navigator.onLine) unavailable();
      };
    }
    join();
  }
  void Promise.resolve().then(start).catch(fail);
  return {
    send,
    done: done.promise,
    deadline,
    get canRetry() {
      return !!attempt && attempt === current && attempt.retry && Date.now() < deadline;
    },
    close() {
      if (phase === "active" && dc?.readyState === "open") {
        try {
          dc.send(JSON.stringify({ t: "leave", epoch }));
        } catch {
          return end("lost");
        }
        end("closed");
      } else end("failed");
    },
  };
}
