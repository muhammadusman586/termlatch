import {
  digest,
  nonce,
  returnPeer,
  rotate,
  signingKey,
  verifier,
  type Prompt,
} from "@termlatch/pairing/mac";
import {
  agentMessageSchema,
  readReturn,
  returnFrame,
  parseClientMessage,
  type Mode,
  type ReturnRecord,
} from "@termlatch/protocol";
import { startSession } from "./session.ts";
import type { startShell } from "./shell.ts";

type Frame = string | Uint8Array;
type Initial = { send(data: Frame): void; close(): void; signal: AbortSignal };
export function attended(
  origin: string,
  mode: Mode,
  initial: Initial,
  open: typeof startShell,
  prompt: Prompt,
  notice: (text: string) => void,
) {
  let phase:
    | "enrol"
    | "keys"
    | "saving"
    | "ordinary"
    | "active"
    | "waiting"
    | "rotating"
    | "receipt"
    | "replay"
    | "grant"
    | "ended" = "enrol";
  let mac: Awaited<ReturnType<typeof verifier>> | undefined,
    phone: Awaited<ReturnType<typeof verifier>> | undefined;
  let current: ReturnRecord | undefined, pending: ReturnRecord | undefined;
  let expected = "",
    grantEpoch = 0,
    deadline = 0;
  let peer: ReturnType<typeof returnPeer> | undefined;
  let timer: NodeJS.Timeout | undefined, heartbeat: NodeJS.Timeout | undefined;
  let pulse: string | undefined;
  let heartbeatExpires = 0;
  const enrolUntil = Date.now() + 10000;
  let ended = false;
  const done = Promise.withResolvers<void>();

  function stop() {
    if (phase === "ended") return;
    phase = "ended";
    current = pending = undefined;
    mac = phone = undefined;
    expected = "";
    clearTimeout(timer);
    clearInterval(heartbeat);
    peer?.close(true);
    peer = undefined;
    initial.close();
    done.resolve(session?.stop());
  }
  function stale() {
    if (phase !== "active" || Date.now() < heartbeatExpires) return false;
    lost();
    return true;
  }
  function send(data: Frame) {
    if (stale()) return;
    if (phase === "ended" || phase === "waiting" || phase === "rotating") return;
    if (deadline && Date.now() >= deadline) return stop();
    if (peer) peer.send(data);
    else initial.send(data);
  }
  function heartbeatStart() {
    pulse = undefined;
    heartbeatExpires = Date.now() + 10000;
    heartbeat = setInterval(() => {
      if (phase !== "active" || stale() || pulse) return;
      heartbeatExpires = Math.min(heartbeatExpires, Date.now() + 5000);
      pulse = nonce();
      send(returnFrame({ v: 1, t: "pulse", nonce: pulse }));
    }, 5000);
  }
  function lost() {
    if (phase !== "active" || !current || !mac || !phone || !session?.detach())
      return stop();
    phase = "waiting";
    deadline = Math.min(heartbeatExpires, Date.now()) + 60000;
    const remaining = deadline - Date.now();
    if (remaining <= 0) return stop();
    timer = setTimeout(stop, remaining);
    clearInterval(heartbeat);
    peer?.close();
    peer = undefined;
    initial.close();
    notice("Phone disconnected · waiting up to 60 seconds · Ctrl+C to stop");
    const record = { ...current, mode };
    current = undefined;
    try {
      peer = returnPeer(
        record,
        mac,
        phone,
        deadline,
        (step, signal) => {
          notice("Phone returning · " + mode + " · Ctrl+C to stop");
          return prompt(step, signal);
        },
        {
          eligible(seq) {
            return (
              phase === "waiting" && mode === record.mode && !!session?.canResume(seq)
            );
          },
          approved(seq) {
            if (phase !== "waiting" || mode !== record.mode || Date.now() >= deadline)
              return stop();
            phase = "rotating";
            cursor = seq;
            void replace(rotate(record)).catch(stop);
          },
          receive,
          lost,
          stop,
        },
      );
    } catch {
      stop();
    }
  }
  let cursor: number | null = null;
  async function replace(record: ReturnRecord) {
    const shared = await digest(record);
    if (phase !== "keys" && phase !== "rotating") return;
    if (phase === "keys" && Date.now() >= enrolUntil) return ordinary();
    phase = phase === "keys" ? "saving" : "receipt";
    pending = record;
    expected = shared;
    send(returnFrame({ v: 1, t: "replace", record }));
  }
  async function enrol(raw: string) {
    const [pair, pinned] = await Promise.all([signingKey(), verifier(raw)]);
    if (phase !== "keys") return;
    mac = pair.key;
    phone = pinned;
    await replace(rotate({ origin, mode, mac: pair.publicKey, phone: raw }));
  }
  function ordinary() {
    if (!["enrol", "keys", "saving"].includes(phase)) return stop();
    clearTimeout(timer);
    phase = "ordinary";
    session.disableRecovery();
    expected = "";
    pending = undefined;
    mac = phone = undefined;
    send(returnFrame({ v: 1, t: "decline" }));
    notice("Phone return unavailable · disconnect stops the shell");
  }
  function activate() {
    clearTimeout(timer);
    deadline = 0;
    current = pending;
    pending = undefined;
    expected = "";
    phase = "active";
    heartbeatStart();
  }
  function receive(data: Frame) {
    if (phase === "ended" || stale()) return;
    if (deadline && (Date.now() >= deadline || !peer?.connected())) return stop();
    if (["enrol", "keys", "saving"].includes(phase) && Date.now() >= enrolUntil)
      ordinary();
    const msg = readReturn(data);
    if (phase === "grant") {
      if (
        msg?.t !== "granted" ||
        !pending ||
        msg.id !== pending.id ||
        msg.generation !== pending.generation ||
        msg.epoch !== grantEpoch ||
        mode !== pending.mode ||
        !peer?.activate()
      )
        return stop();
      activate();
      if (!session?.confirm()) return stop();
      notice("Phone returned · " + mode + " · Ctrl+C to stop");
      return;
    }
    if (phase === "receipt" || (phase === "saving" && msg?.t === "saved")) {
      if (
        msg?.t !== "saved" ||
        !pending ||
        msg.id !== pending.id ||
        msg.generation !== pending.generation ||
        msg.digest !== expected ||
        pending.mode !== mode
      )
        return phase === "saving" ? ordinary() : stop();
      if (phase === "saving") {
        const { id, generation } = pending;
        activate();
        return send(returnFrame({ v: 1, t: "enrolled", id, generation }));
      }
      phase = "replay";
      if (!session?.resume(cursor)) stop();
      return;
    }
    if (phase === "enrol" && msg?.t === "key") {
      phase = "keys";
      void enrol(msg.phone).catch(ordinary);
      return;
    }
    if (
      phase === "ordinary" &&
      (msg?.t === "key" || msg?.t === "decline" || msg?.t === "saved")
    )
      return;
    if (msg?.t === "decline") return ordinary();
    if (phase === "active" && msg?.t === "alive" && pulse === msg.nonce) {
      pulse = undefined;
      heartbeatExpires = Date.now() + 10000;
      return;
    }
    if (
      phase === "replay" &&
      (typeof data !== "string" || parseClientMessage(data)?.t !== "ack")
    )
      return stop();
    if (msg || phase === "rotating" || phase === "waiting") return stop();
    session?.receive(data);
  }
  const session = startSession(
    {
      send(frame) {
        if (!(frame instanceof Uint8Array)) {
          if (frame.t === "exit") ended = true;
          if (phase === "replay" && frame.t === "grant") {
            if (frame.mode !== pending?.mode || mode !== frame.mode) return stop();
            phase = "grant";
            grantEpoch = frame.epoch;
          }
        }
        send(
          frame instanceof Uint8Array
            ? frame
            : JSON.stringify(agentMessageSchema.parse(frame)),
        );
      },
      close: stop,
    },
    mode,
    open,
    true,
    true,
  );
  function disconnected() {
    if (initial.signal.reason === "revoked") return stop();
    if (!peer && phase !== "waiting" && phase !== "ended") lost();
  }
  if (initial.signal.aborted) stop();
  else {
    initial.signal.addEventListener("abort", disconnected, { once: true });
    timer = setTimeout(ordinary, 10000);
    send(returnFrame({ v: 1, t: "enrol" }));
  }
  return {
    receive(data: Frame) {
      if (!initial.signal.aborted) receive(data);
    },
    stop,
    done: done.promise,
    get ended() {
      return ended;
    },
    viewOnly() {
      if (mode === "view") return;
      mode = "view";
      if (deadline) return stop();
      session?.grant(mode);
    },
  };
}
