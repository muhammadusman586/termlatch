import { readPrompt, startMac, type Prompt } from "@termlatch/pairing/mac";
import { agentMessageSchema } from "@termlatch/protocol";
import { invitationText } from "./qr.ts";
import { startSession } from "./session.ts";
import { startShell } from "./shell.ts";

export function startRtcTerminal(
  origin: string,
  showLink: (link: string) => void,
  prompt?: Prompt,
  open = startShell,
) {
  let session: ReturnType<typeof startSession> | undefined;
  const mac = startMac(origin, showLink, prompt, (mode, channel) => {
    const active = startSession(
      {
        send(frame) {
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
    else channel.signal.addEventListener("abort", active.stop, { once: true });
    return active.receive;
  });
  return {
    revoke: mac.stop,
    viewOnly: () => session?.grant("view"),
    done: mac.done.then(async (mode) => {
      await session?.stop();
      return mode;
    }),
  };
}

if (import.meta.main) {
  const origin = process.argv[2];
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
      const text = invitationText(link, process.stdout);
      pendingLine = !text.endsWith("\n");
      process.stdout.write(text);
    },
    (step, signal) => {
      finishLine();
      return readPrompt(step, signal);
    },
  );
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
  for (const signal of signals) process.on(signal, agent.revoke);
  await agent.done;
  finishLine();
  for (const signal of signals) process.off(signal, agent.revoke);
}
