import { execFile } from "node:child_process";
import { createInterface, type Interface } from "node:readline";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { Mode } from "@termlatch/protocol";
import { serve } from "./server.ts";

const webDist = fileURLToPath(new URL("../../web/dist/", import.meta.url));

export function prompt(reader: Interface) {
  return new Promise<Mode | undefined>((resolve) => {
    function decide(line?: string) {
      clearTimeout(timeout);
      reader.off("line", decide);
      reader.off("close", decide);
      resolve(line === "view" || line === "type" ? line : undefined);
    }
    const timeout = setTimeout(decide, 60_000);
    reader.once("line", decide);
    reader.once("close", decide);
  });
}

export async function runAgent(
  dist = webDist,
  openLink = async (link: string) => {
    await promisify(execFile)("/usr/bin/open", [link]);
  },
) {
  const { stdin, stdout } = process;
  if (!stdin.isTTY || !stdout.isTTY) throw Error("Interactive terminal required");
  const reader = createInterface({ input: stdin, terminal: false });
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
  function finish() {
    reader.close();
    for (const signal of signals) process.off(signal, stop);
  }
  function stop() {
    agent.stop();
  }
  const agent = await serve(
    dist,
    () => {
      stdout.write(
        "Allow access to a new shell? Enter view or type (default deny after 60s): ",
      );
      return prompt(reader);
    },
    finish,
  ).catch((error) => {
    reader.close();
    throw error;
  });
  for (const signal of signals) process.once(signal, stop);
  reader.once("close", stop);
  stdout.write(`Open within 5 minutes. Press Ctrl+C here to stop.\n${agent.link}\n`);
  try {
    await openLink(agent.link);
  } catch {
    stdout.write("Open the link above manually.\n");
  }
}

if (import.meta.main) {
  const manual = process.argv.slice(2).includes("--no-open");
  runAgent(webDist, manual ? async () => {} : undefined).catch(() => {
    process.stderr.write(
      "Could not start Termlatch. Use an interactive terminal and build apps/web first.\n",
    );
    process.exitCode = 1;
  });
}
