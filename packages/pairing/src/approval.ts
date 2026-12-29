import { randomInt } from "node:crypto";
import { stdin, stdout } from "node:process";
import type { Mode } from "@termlatch/protocol";

export type Prompt = (
  step: "code" | "mode",
  signal: AbortSignal,
) => Promise<string | undefined>;

const codeQuestion = [
  "",
  "A device opened the link.",
  "Type the four digits on your phone, then press Return.",
  "You get one try, within a minute.",
  "No digits on your phone? Press Ctrl+C.",
  "",
  "Code: ",
];

const modeQuestion = [
  "",
  "The digits match. What may the phone do?",
  "",
  "  view   watch only",
  "  type   run commands as you, on this Mac",
  "",
  "Anything else means no.",
  "Answer (view or type): ",
];

export const readPrompt: Prompt = (step, signal) => ask(step, signal);
export const readReturnPrompt: Prompt = (_, signal) => ask("return", signal);
async function ask(step: "code" | "mode" | "return", signal: AbortSignal) {
  if (!stdin.isTTY || !stdout.isTTY || signal.aborted) return "";
  return new Promise<string | undefined>((resolve) => {
    const raw = stdin.isRaw;
    let input = "";
    const abort = () => finish("");

    function finish(value: string | undefined) {
      signal.removeEventListener("abort", abort);
      stdin.off("data", data);
      stdin.off("end", abort);
      stdin.setRawMode(raw);
      stdin.pause();
      stdout.write("\n");
      resolve(value);
    }

    function data(chunk: Buffer) {
      const typed = chunk.toString();
      if (typed.includes("\x03")) return finish(undefined);
      if (!/^[a-z0-9\x08\x7f]*[\r\n]?$/.test(typed)) return abort();
      for (const char of typed) {
        if (char === "\r" || char === "\n") return finish(input);
        if (char === "\x7f" || char === "\b") {
          if (input) {
            input = input.slice(0, -1);
            stdout.write("\b \b");
          }
        } else {
          if (input.length >= 64) return abort();
          input += char;
          stdout.write(step === "return" ? "*" : char);
        }
      }
    }

    stdin.setRawMode(true);
    signal.addEventListener("abort", abort, { once: true });
    stdin.once("end", abort);
    stdin.on("data", data);
    stdout.write(
      step === "return"
        ? "Type the four new digits shown on your phone. One try. Code: "
        : (step === "code" ? codeQuestion : modeQuestion).join("\n"),
    );
    stdin.resume();
  });
}

export type Refusal = "wrong-code" | "denied" | "timeout" | "phone-left" | "stopped";

export async function approve(
  prompt: Prompt,
  signal: AbortSignal,
  expires: number,
  sendCode: (code: string) => void,
  connected: () => boolean,
  accepted: () => void,
): Promise<Mode | Refusal> {
  const deadline = Math.min(expires, Date.now() + 60000);
  function interrupted(): Refusal | undefined {
    if (signal.aborted) {
      if (signal.reason === "phone-left" || signal.reason === "timeout")
        return signal.reason;
      return "stopped";
    }
    if (Date.now() >= deadline) return "timeout";
    if (!connected()) return "phone-left";
  }
  const initial = interrupted();
  if (initial) return initial;
  const code = randomInt(10000).toString().padStart(4, "0");
  sendCode(code);
  const entry = await prompt("code", signal);
  const stopped = interrupted();
  if (stopped) return stopped;
  if (entry === undefined) return "stopped";
  if (entry !== code) return "wrong-code";
  accepted();
  const mode = await prompt("mode", signal);
  const reason = interrupted();
  if (reason) return reason;
  if (mode === undefined) return "stopped";
  return mode === "view" || mode === "type" ? mode : "denied";
}
