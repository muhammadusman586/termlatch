import { takeInvite } from "./fragment.js";
import "./no-eval.js";
import { webRtc, type ConnectPairing } from "./webrtc.js";
import { webSocket } from "./websocket.js";
import type { Connect } from "./transport.js";

const shape = /^#v1\.[\w-]{22}\.[\w-]{43}$/;

export type Link =
  | { kind: "loopback"; invite: string; connect: Connect }
  | { kind: "pairing"; connect: ConnectPairing };

export function takeLink(live = false): Link | undefined {
  if (!live && shape.test(location.hash)) {
    return { kind: "pairing", connect: webRtc() };
  }
  const invite = takeInvite();
  if (live || !invite) return undefined;
  const connect = webSocket(`ws://${location.host}/terminal`);
  return { kind: "loopback", invite, connect };
}

export const firstLink = takeLink();
