import { connectTerminal } from "@termlatch/pairing/browser";
import type { Transport } from "./transport.js";

export type PairingEnd = "stopped" | "lost" | "failed" | "busy";

export type PairingEvents = {
  code(code: string): void;
  accepted(): void;
  text(message: string): void;
  binary(data: Uint8Array): void;
  close(end: PairingEnd): void;
};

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
  try {
    const events = {
      accepted: () => tell((events) => events.accepted()),
      text: (message: string) => tell((events) => events.text(message)),
      binary: (data: Uint8Array) => tell((events) => events.binary(data)),
      close: () => {},
    };
    const { send, close, done } = connectTerminal(
      (code) => tell((events) => events.code(code)),
      events,
    );
    void done.then((outcome) => tell((events) => events.close(ending(outcome))));
    return { send, close };
  } catch {
    history.replaceState(null, "", "/");
    tell((events) => events.close("failed"));
    return { send: () => {}, close: () => {} };
  }
}

function ending(outcome: string): PairingEnd {
  if (outcome === "stopped" || outcome === "failed" || outcome === "busy") return outcome;
  return "lost";
}
