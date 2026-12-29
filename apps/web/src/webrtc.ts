import {
  connectTerminal,
  type TerminalEnd,
  type TerminalEvents,
} from "@termlatch/pairing/browser";
import type { Transport } from "./transport.js";

export type PairingEvents = Required<TerminalEvents> & { code(code: string): void };

export type ConnectPairing = (events: PairingEvents) => Transport;

type Tell = (act: (events: PairingEvents) => void) => void;

export function webRtc(): ConnectPairing {
  let events: PairingEvents | undefined;
  const early: ((events: PairingEvents) => void)[] = [];
  const transport = open((act) => {
    if (events) act(events);
    else early.push(act);
  });

  return (given) => {
    queueMicrotask(() => {
      events = given;
      for (const act of early.splice(0)) act(given);
    });
    return transport;
  };
}

function open(tell: Tell): Transport {
  const close = (end: TerminalEnd) => tell((events) => events.close(end));
  try {
    return connectTerminal((code) => tell((events) => events.code(code)), {
      accepted: () => tell((events) => events.accepted()),
      text: (message) => tell((events) => events.text(message)),
      binary: (data) => tell((events) => events.binary(data)),
      close,
    });
  } catch {
    history.replaceState(null, "", "/");
    close("failed");
    return { send: () => false, close: () => {} };
  }
}
