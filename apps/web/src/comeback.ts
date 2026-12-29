import {
  parseAgentMessage,
  PROTOCOL_VERSION,
  type ClientMessage,
} from "@termlatch/protocol";
import type { Recovery } from "./recovery.js";
import type { Connect, Transport, TransportEvents } from "./transport.js";

export type Failure = "refused" | "elsewhere" | "too-much";

const AGAIN_MS = 200;
const UNREACHABLE_MS = 2000;
const REFUSALS = 3;

export type ComebackOptions = {
  connect: Connect;
  recovery: Recovery;
  seq: number | null;
  until: number;
  leaving(): boolean;
  back(transport: Transport, seq: number | null): TransportEvents;
  fail(reason: Failure): void;
};

export function comeBack(options: ComebackOptions): void {
  const { connect, recovery, seq, until, leaving, back, fail } = options;
  let cursor = seq;
  let hasHistory = true;
  let refusals = 0;
  let failed = false;
  let since = Date.now();
  let finished = false;
  let current: Transport | undefined;
  const deadline = setTimeout(() => stop("refused"), until - Date.now());
  const unreachable = () => failed && Date.now() - since >= UNREACHABLE_MS;
  const watch = () => setTimeout(() => unreachable() && stop("refused"), UNREACHABLE_MS);
  let quiet = watch();

  function finish(): boolean {
    if (finished) return false;
    clearTimeout(deadline);
    clearTimeout(quiet);
    return (finished = true);
  }

  function stop(reason: Failure): void {
    if (!finish()) return;
    fail(reason);
    current?.close();
  }

  function again(opened: boolean, proved: boolean): void {
    if (finished) return;
    if (opened) {
      refusals += 1;
      cursor = hasHistory && (proved || seq === null) ? null : seq;
      since = Date.now();
      quiet = watch();
    } else failed = true;
    if (refusals >= REFUSALS || unreachable()) return stop("refused");
    setTimeout(attempt, AGAIN_MS);
  }

  function attempt(): void {
    if (finished) return;
    if (Date.now() >= until) return stop("refused");
    if (leaving()) return void setTimeout(attempt, AGAIN_MS);
    const from = cursor;
    let step: "opening" | "asked" | "challenged" | "proved" | "over" = "opening";
    let rest: TransportEvents | undefined;
    const send = (message: ClientMessage) => transport.send(JSON.stringify(message));

    async function prove(nonce: string): Promise<void> {
      const signature = await recovery.sign(location.origin, nonce, from);
      if (step !== "challenged" || finished) return;
      step = "proved";
      send({ t: "proof", signature });
    }

    const transport = connect({
      open() {
        if (finished) return;
        step = "asked";
        failed = false;
        clearTimeout(quiet);
        send({ t: "resume", v: PROTOCOL_VERSION, ticket: recovery.ticket!, seq: from });
      },
      text(text) {
        if (rest) return rest.text(text);
        if (finished || step === "over") return;
        const message = parseAgentMessage(text);
        if (step === "asked" && message?.t === "challenge") {
          step = "challenged";
          void prove(message.nonce).catch(() => stop("refused"));
        } else if (step === "proved" && message?.t === "ticket") {
          finish();
          recovery.keep(message.ticket);
          rest = back(transport, from);
        } else if (step === "proved" && message?.t === "reload-off") {
          if (seq === null) return stop("too-much");
          hasHistory = false;
        } else stop("refused");
      },
      binary(data) {
        if (rest) rest.binary(data);
        else stop("refused");
      },
      close() {
        if (rest) return rest.close();
        if (step === "over") return;
        const opened = step !== "opening";
        const proved = step === "proved";
        step = "over";
        again(opened, proved);
      },
    });
    current = transport;
  }

  void recovery.reopen().then((found) => {
    if (found === "ready") attempt();
    else stop(found === "elsewhere" ? "elsewhere" : "refused");
  });
}
