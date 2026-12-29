import {
  readPrompt,
  readReturnPrompt,
  startMac,
  type Prompt,
} from "@termlatch/pairing/mac";
import { attended } from "./attended.ts";
import { connected, endings } from "./messages.ts";
import { agentMessageSchema, type Mode } from "@termlatch/protocol";
import { invitationText } from "./qr.ts";
import { startSession } from "./session.ts";
import { startShell } from "./shell.ts";

export function startRtcTerminal(
  origin: string,
  showLink: (link: string) => void,
  prompt?: Prompt,
  open = startShell,
  onConnected?: (mode: Mode) => void,
  phoneReturn?: { notice(text: string): void; prompt?: Prompt },
) {
  let ended = false;
  let phone: ReturnType<typeof attended> | undefined;
  let revoked = false;
  let session: ReturnType<typeof startSession> | undefined;
  const mac = startMac(origin, showLink, prompt, (mode, channel) => {
    if (phoneReturn && channel.recovery) {
      phone = attended(
        origin,
        mode,
        channel,
        open,
        phoneReturn.prompt ?? prompt ?? readReturnPrompt,
        phoneReturn.notice,
      );
      if (!channel.signal.aborted) onConnected?.(mode);
      return phone.receive;
    }
    if (phoneReturn)
      phoneReturn.notice("Phone return unavailable · disconnect stops the shell");
    const active = startSession(
      {
        send(frame) {
          if (!(frame instanceof Uint8Array) && frame.t === "exit") ended = true;
          channel.send(
            frame instanceof Uint8Array
              ? frame
              : JSON.stringify(agentMessageSchema.parse(frame)),
          );
        },
        close: channel.close,
      },
      mode,
      open,
    );
    session = active;
    if (channel.signal.aborted) active.stop();
    else {
      channel.signal.addEventListener("abort", active.stop, { once: true });
      onConnected?.(mode);
    }
    return active.receive;
  });
  return {
    revoke() {
      revoked = true;
      mac.stop();
      phone?.stop();
    },
    get ending() {
      if (phone)
        return phone.ended
          ? ("ended" as const)
          : revoked
            ? ("revoked" as const)
            : ("disconnected" as const);
      return ended
        ? ("ended" as const)
        : mac.ending === "disconnected" && !session
          ? ("failed" as const)
          : mac.ending;
    },
    viewOnly: () => (phone ? phone.viewOnly() : session?.grant("view")),
    done: mac.done.then(async (mode) => {
      await phone?.done;
      await session?.stop();
      return mode;
    }),
  };
}

if (import.meta.main) {
  const [origin, option, ...extra] = process.argv.slice(2);
  const allowReturn = option === "--return" || option === "--phone-return";
  if (extra.length || (option !== undefined && !allowReturn)) {
    process.stderr.write("Unexpected arguments. Run termlatch help.\n");
    process.exit(1);
  }
  if (!origin || !process.stdin.isTTY || !process.stdout.isTTY)
    throw Error("Run in a terminal with an allowed signalling origin");
  let pendingLine = false;
  function finishLine() {
    if (pendingLine) process.stdout.write("\n");
    pendingLine = false;
  }
  const agent = startRtcTerminal(
    origin,
    (link) => {
      const text = invitationText(link, process.stdout, allowReturn);
      pendingLine = !text.endsWith("\n");
      process.stdout.write(text);
    },
    (step, signal) => {
      finishLine();
      return readPrompt(step, signal);
    },
    startShell,
    (mode) => process.stdout.write(connected[mode].join("\n") + "\n"),
    allowReturn
      ? { prompt: readReturnPrompt, notice: (text) => process.stdout.write(text + "\n") }
      : undefined,
  );
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
  for (const signal of signals) process.on(signal, agent.revoke);
  await agent.done;
  finishLine();
  if (agent.ending) process.stdout.write(endings[agent.ending].join("\n") + "\n");
  for (const signal of signals) process.off(signal, agent.revoke);
}
