import { returnTerminal } from "../src/return-browser.ts";
import { readReturn, type ReturnRecord } from "@termlatch/protocol";
export { prepareKey, save } from "../src/phone-store.ts";

export type Fault =
  | "proof"
  | "extra"
  | "replace"
  | "saved"
  | "replay"
  | "window1"
  | "window2"
  | "final-ack"
  | "granted"
  | "partition"
  | "none";
export const seen = {
  code: 0,
  seconds: 0,
  frames: 0,
  grant: 0,
  replay: 0,
  pulses: 0,
  closed: false,
  blocked: false,
};
let held = "";
let send: (data: string) => void;
let channel: RTCDataChannel;
export let extra: () => void;
let next: ReturnRecord | undefined;
export const replacement = () => next;
export const heldFrame = () => held;
export const deliver = (raw: string) => send(raw);
export const disconnect = () => channel.close();

export function wakeLate() {
  const now = Date.now();
  Date.now = () => now + 61000;
}

export function begin(record: ReturnRecord, fault: Fault) {
  sessionStorage.setItem("termlatch-phone-v1", JSON.stringify(record));
  const create = RTCPeerConnection.prototype.createDataChannel;
  RTCPeerConnection.prototype.createDataChannel = function (label, options) {
    extra = () => {
      this.createDataChannel("unexpected", { id: 7 });
    };
    channel = create.call(this, label, options);
    send = channel.send.bind(channel);
    channel.addEventListener("message", (event) => {
      const msg = readReturn(event.data);
      if (msg?.t === "replace") {
        next = msg.record;
        if (fault === "replace") {
          event.stopImmediatePropagation();
          seen.blocked = true;
          channel.close();
        }
      }
    });
    Object.defineProperty(channel, "send", {
      value(data: string) {
        const msg = readReturn(data);
        if (msg?.t === "alive" && fault === "partition") {
          seen.pulses++;
          return;
        }
        if (
          (msg?.t === "return-proof" && (fault === "proof" || fault === "extra")) ||
          (msg?.t === "saved" && fault === "saved") ||
          (msg?.t === "granted" && fault === "granted")
        ) {
          held = data;
          seen.blocked = true;
          return;
        }
        send(data);
      },
    });
    return channel;
  };
  let epoch = 0;
  const transport = returnTerminal(
    (code, seconds) => {
      seen.seconds = seconds;
      seen.code++;
      window.display(code);
    },
    {
      binary() {
        seen.frames++;
        if (
          (fault === "window1" && seen.frames === 16) ||
          (fault === "window2" && seen.frames === 32) ||
          (fault === "final-ack" && seen.frames === 33)
        ) {
          seen.blocked = true;
          channel.close();
          return;
        }
        if (seen.frames % 16 === 0 || seen.frames === 33)
          transport.send(JSON.stringify({ t: "ack", epoch, seq: seen.frames }));
      },
      text(raw) {
        const msg = JSON.parse(raw);
        if (msg.t === "replay") {
          seen.replay++;
          epoch = msg.epoch;
          if (fault === "replay") {
            seen.blocked = true;
            channel.close();
          }
        }
        if (msg.t === "grant") seen.grant++;
      },
      close() {
        seen.closed = true;
      },
    },
  );
}
export function tryReturn() {
  seen.closed = false;
  return returnTerminal(window.display, {
    text() {},
    binary() {},
    close() {
      seen.closed = true;
    },
  });
}
