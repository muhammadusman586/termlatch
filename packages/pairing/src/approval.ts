import { randomInt } from "node:crypto";
import { stdin, stdout } from "node:process";
import type { Mode } from "@termlatch/protocol";

export type Prompt = (
  step: "code" | "mode",
  signal: AbortSignal,
) => Promise<string | undefined>;

export const readPrompt: Prompt = async (step, signal) => {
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
          stdout.write(char);
        }
      }
    }

    stdin.setRawMode(true);
    signal.addEventListener("abort", abort, { once: true });
    stdin.once("end", abort);
    stdin.on("data", data);
    stdout.write(
      step === "code"
        ? "Enter the four digits on your phone: "
        : "Enter view or type (default deny): ",
    );
    stdin.resume();
  });
};

export async function approve(
  prompt: Prompt,
  signal: AbortSignal,
  expires: number,
  sendCode: (code: string) => void,
  connected: () => boolean,
): Promise<Mode | undefined> {
  const deadline = Math.min(expires, Date.now() + 60000);
  const live = () => !signal.aborted && connected() && Date.now() < deadline;
  if (!live()) return;
  const code = randomInt(10000).toString().padStart(4, "0");
  sendCode(code);
  if (!live() || (await prompt("code", signal)) !== code || !live()) return;
  const mode = await prompt("mode", signal);
  if (live() && (mode === "view" || mode === "type")) return mode;
}
