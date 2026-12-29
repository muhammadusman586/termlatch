import {
  MAX_FRAME_BYTES,
  PROTOCOL_VERSION as v,
  parseSignal,
  readCheck,
  type CheckMessage,
  type Mode,
} from "@termlatch/protocol";
import { frame, parseLink, hash, open, seal, nonce } from "./wire.ts";
import { pageNetwork, STUN_SERVER } from "./network.ts";
import { fingerprint } from "./dtls.ts";
import { terminalSender } from "./sender.ts";
import { iceSdp } from "./ice.ts";

import { verify } from "./certificate.ts";
import {
  readReturn,
  returnFrame,
  parseAgentMessage,
  type ReturnRecord,
} from "@termlatch/protocol";
import { prepareKey, save, forget, loadKey } from "./phone-store.ts";
export { returnTerminal } from "./return-browser.ts";

export type Outcome = Mode | "busy" | "failed";

export function pairPhone(
  showCode: (code: string) => void,
  signal?: AbortSignal,
  attach?: (channel: RTCDataChannel) => void,
  accepted?: () => void,
  recovery = false,
): Promise<Outcome> {
  const { origin, href } = location;
  const invite = parseLink(href, origin);
  history.replaceState(null, "", "/");
  if (!invite || signal?.aborted) return Promise.resolve("failed");
  const { r, key } = invite;
  const network = pageNetwork(origin);
  const ws = new WebSocket(network.signal);
  const done = Promise.withResolvers<Outcome>();
  let approved: Mode | undefined;
  let pc: RTCPeerConnection | undefined;
  let dc: RTCDataChannel | undefined;
  let phase:
    | "challenge"
    | "gathering"
    | "answer"
    | "verifying"
    | "ready"
    | "code"
    | "accepted"
    | "ended" = "challenge";
  let a = "",
    b = "",
    offerHash = "";
  const timer = setTimeout(fail, 300000);

  function finish(result: Outcome) {
    if (phase === "ended") return;
    phase = "ended";
    key.fill(0);
    clearTimeout(timer);
    signal?.removeEventListener("abort", fail);
    ws.close();
    dc?.close();
    pc?.close();
    done.resolve(result);
  }

  function fail() {
    finish("failed");
  }

  function disconnected() {
    finish(approved ?? "failed");
  }

  function send(msg: CheckMessage) {
    if (!dc || dc.readyState !== "open") return fail();
    dc.send(JSON.stringify(msg));
  }

  function receive(data: unknown) {
    const msg = readCheck(data);
    if (phase === "ready" && msg?.t === "code") {
      phase = "code";
      showCode(msg.code);
      return;
    }
    if (phase === "code" && msg?.t === "accepted") {
      phase = "accepted";
      accepted?.();
      return;
    }
    if (phase === "accepted" && msg?.t === "approved") {
      if (approved || !dc || dc.readyState !== "open") return fail();
      send({
        t: "confirmed",
        text: "Phone connected",
        ...(recovery && { recovery: true as const }),
      });
      approved = msg.mode;
      key.fill(0);
      if (attach) {
        clearTimeout(timer);
        ws.onerror = ws.onclose = ws.onmessage = null;
        attach(dc);
      }
      return;
    }
    fail();
  }

  async function prepare() {
    const peer = new RTCPeerConnection({
      iceServers: network.hosted ? [{ urls: STUN_SERVER }] : [],
    });
    pc = peer;
    peer.onconnectionstatechange = () => {
      if (["disconnected", "failed", "closed"].includes(peer.connectionState))
        disconnected();
    };
    peer.ondatachannel = fail;
    const channel = peer.createDataChannel("pairing", { ordered: true });
    dc = channel;
    channel.onerror = disconnected;
    channel.onclose = disconnected;
    channel.onmessage = (event) => {
      try {
        receive(event.data);
      } catch {
        fail();
      }
    };
    const gathered = new Promise<void>((resolve) => {
      peer.onicegatheringstatechange = () => {
        if (peer.iceGatheringState === "complete") resolve();
      };
    });
    await peer.setLocalDescription(await peer.createOffer());
    await gathered;
    const raw = peer.localDescription?.sdp;
    const sdp = raw && network.hosted ? iceSdp(raw, true, "local") : raw;
    if (!sdp || !fingerprint(sdp) || phase !== "gathering") return fail();
    offerHash = await hash(sdp);
    const body = await seal(key, { v, r, a, b, sdp, kind: "offer", role: "browser" });
    if (phase !== "gathering") return fail();
    phase = "answer";
    ws.send(frame({ t: "offer", body }));
  }

  async function handle(data: unknown) {
    const msg = parseSignal(data);
    if (phase === "challenge" && msg?.t === "busy") return finish("busy");
    if (phase === "challenge" && msg?.t === "challenge") {
      phase = "gathering";
      const challenge = await open(key, r, msg.body);
      if (
        phase !== "gathering" ||
        challenge?.kind !== "challenge" ||
        challenge.origin !== (network.hosted ? origin : undefined)
      )
        return fail();
      a = challenge.a;
      b = nonce();
      return prepare();
    }
    if (phase !== "answer" || msg?.t !== "answer" || !pc || !dc) return fail();
    phase = "verifying";
    const answer = await open(key, r, msg.body);
    if (
      phase !== "verifying" ||
      answer?.kind !== "answer" ||
      answer.a !== a ||
      answer.b !== b ||
      answer.offerHash !== offerHash
    )
      return fail();
    const expected = fingerprint(answer.sdp);
    const sdp = iceSdp(answer.sdp, network.hosted, "answer");
    if (!expected || !sdp) return fail();
    const peer = pc;
    dc.onopen = () => {
      void verify(peer, expected)
        .then((ok) => {
          if (!ok || phase !== "verifying") return fail();
          phase = "ready";
          send({ t: "ready", a, b });
        })
        .catch(fail);
    };
    await peer.setRemoteDescription({ type: "answer", sdp });
  }

  signal?.addEventListener("abort", fail, { once: true });
  ws.onopen = () => ws.send(frame({ t: "join", v, room: r }));
  ws.onmessage = (event) => {
    void handle(event.data).catch(fail);
  };
  ws.onerror = fail;
  ws.onclose = disconnected;
  return done.promise;
}

export type TerminalEnd = "stopped" | "lost" | "closed" | "failed" | "busy";

export type TerminalEvents = {
  accepted?(): void;
  text(message: string): void;
  binary(data: Uint8Array): void;
  close(reason: TerminalEnd): void;
};

export function connectTerminal(
  showCode: (code: string) => void,
  events: TerminalEvents & { enrolled?(): void },
) {
  const controller = new AbortController();
  let sender: ReturnType<typeof terminalSender> | undefined;
  let ending: TerminalEnd | undefined;
  let record: ReturnRecord | undefined;
  let phone: string | undefined;
  let mode: Mode | undefined;
  let enrolling = false;
  let epoch = 0;
  let active: RTCDataChannel | undefined;
  let lastPulse = 0;
  let watch: ReturnType<typeof setInterval> | undefined;
  function end(reason: TerminalEnd) {
    if (ending) return;
    if (
      reason === "closed" &&
      epoch &&
      events.enrolled &&
      active?.readyState === "open"
    ) {
      try {
        active.send(JSON.stringify({ t: "leave", epoch }));
      } catch {
        reason = "lost";
      }
    }
    if (record && (reason === "stopped" || reason === "closed")) forget(record);
    clearInterval(watch);
    ending ??= reason;
    sender?.clear();
    sender = undefined;
    controller.abort();
  }
  const done = pairPhone(
    showCode,
    controller.signal,
    (dc) => {
      active = dc;
      sender = terminalSender(dc, () => end("lost"));
      dc.binaryType = "arraybuffer";
      dc.onmessage = ({ data }) => {
        if (!sender) return;
        try {
          const control = readReturn(data);
          if (control) {
            if (!events.enrolled) return end("lost");
            const live = () => enrolling && !!sender && dc.readyState === "open";
            function decline() {
              if (live()) dc.send(returnFrame({ v: 1, t: "decline" }));
            }
            if (control.t === "decline" && enrolling) {
              enrolling = false;
              phone = undefined;
              if (record) forget(record);
              record = undefined;
              return;
            }
            if (
              control.t === "enrolled" &&
              enrolling &&
              record &&
              control.id === record.id &&
              control.generation === record.generation
            ) {
              enrolling = false;
              lastPulse = Date.now();
              watch = setInterval(() => {
                if (Date.now() - lastPulse >= 15000) end("lost");
              }, 5000);
              events.enrolled();
              return;
            }
            if (control.t === "enrol" && !enrolling && !record) {
              enrolling = true;
              void prepareKey()
                .then((key) => {
                  if (!live()) return;
                  phone = key;
                  dc.send(returnFrame({ v: 1, t: "key", phone }));
                })
                .catch(decline);
              return;
            }
            if (
              control.t === "replace" &&
              phone &&
              control.record.phone === phone &&
              control.record.generation === 1 &&
              control.record.mode === mode
            ) {
              phone = undefined;
              void save(control.record, live)
                .then((receipt) => {
                  if (!live()) return;
                  record = control.record;
                  dc.send(receipt);
                })
                .catch(decline);
              return;
            }
            if (control.t === "pulse" && record) {
              lastPulse = Date.now();
              void loadKey(record.phone).catch(() => end("lost"));
              dc.send(returnFrame({ v: 1, t: "alive", nonce: control.nonce }));
              return;
            }
            return end("lost");
          }
          const terminal = typeof data === "string" ? parseAgentMessage(data) : undefined;
          if (terminal?.t === "grant") {
            mode = terminal.mode;
            epoch = terminal.epoch;
          }
          if (terminal?.t === "exit" && record) forget(record);
          if (readCheck(data)?.t === "stopped") return end("stopped");
          if (
            typeof data === "string" &&
            new TextEncoder().encode(data).length <= MAX_FRAME_BYTES
          )
            events.text(data);
          else if (data instanceof ArrayBuffer && data.byteLength <= MAX_FRAME_BYTES)
            events.binary(new Uint8Array(data));
          else end("lost");
        } catch {
          end("lost");
        }
      };
    },
    () => events.accepted?.(),
    !!events.enrolled,
  ).then((result) => {
    clearInterval(watch);
    sender?.clear();
    sender = undefined;
    ending ??= result === "busy" || result === "failed" ? result : "lost";
    events.close(ending);
    return ending;
  });
  function send(data: string | Uint8Array<ArrayBuffer>) {
    return sender?.send(data) ?? false;
  }
  return { send, close: () => end("closed"), done };
}
