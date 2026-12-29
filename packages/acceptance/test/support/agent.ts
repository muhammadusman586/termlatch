import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, type IPty } from "node-pty";
import { onTestFinished } from "vitest";
import { root } from "./setup.ts";

export const PROMPT_TEXT = "Allow access to a new shell?";
const shiftClock = fileURLToPath(new URL("./shift-clock.mjs", import.meta.url));
const cli = join(root, "apps/agent/src/cli.ts");

export interface LaunchOptions {
  args?: string[];
  env?: Record<string, string>;
  shiftable?: boolean;
}

export interface Agent {
  dir: string;
  pid: number;
  link: string;
  token: string;
  host: string;
  port: number;
  exited: Promise<number>;
  hasExited(): boolean;
  output(): string;
  promptCount(): number;
  waitFor(text: string, ms?: number): Promise<void>;
  write(data: string): void;
  approve(mode: "view" | "type"): Promise<void>;
  deny(): Promise<void>;
  shellPids(): number[];
  expire(): void;
  stop(): void;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function childrenOf(pid: number): number[] {
  const result = spawnSync("pgrep", ["-P", String(pid)], { encoding: "utf8" });
  return result.stdout.split("\n").filter(Boolean).map(Number);
}

export function pidsOf(command: string): number[] {
  const result = spawnSync("pgrep", ["-f", command], { encoding: "utf8" });
  if (result.error) throw result.error;
  if (result.status === 1) return [];
  if (result.status !== 0)
    throw new Error(`pgrep failed (${result.status}): ${result.stderr}`);
  return result.stdout.split("\n").filter(Boolean).map(Number);
}

export function running(command: string): boolean {
  return pidsOf(command).length > 0;
}

export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export async function launchAgent(options: LaunchOptions = {}): Promise<Agent> {
  const dir = mkdtempSync(join(tmpdir(), "termlatch-accept-"));
  const shell = existsSync("/bin/zsh") ? "/bin/zsh" : "/bin/bash";
  writeFileSync(join(dir, ".zshrc"), 'unsetopt zle\nPS1="ready>"\n');
  writeFileSync(join(dir, ".bashrc"), 'set +o emacs\nset +o vi\nPS1="ready>"\n');
  const execArgv = options.shiftable ? ["--import", shiftClock] : [];
  const pty: IPty = spawn(
    process.execPath,
    [...execArgv, cli, "--no-open", ...(options.args ?? [])],
    {
      cwd: dir,
      cols: 200,
      rows: 40,
      env: {
        HOME: dir,
        ZDOTDIR: dir,
        SHELL: shell,
        PATH: "/bin:/usr/bin:/usr/sbin:/sbin",
        LANG: "en_US.UTF-8",
        ...options.env,
      },
    },
  );
  let log = "";
  let done = false;
  pty.onData((data) => (log += data));
  const exited = new Promise<number>((resolve) =>
    pty.onExit(({ exitCode }) => {
      done = true;
      resolve(exitCode);
    }),
  );
  const stop = () => {
    if (!done) pty.kill("SIGKILL");
  };
  onTestFinished(async () => {
    for (const child of childrenOf(pty.pid)) {
      try {
        process.kill(child, "SIGKILL");
      } catch {
        void 0;
      }
    }
    stop();
    await Promise.race([exited, sleep(2000)]);
    rmSync(dir, { recursive: true, force: true });
  });
  const waitFor = async (text: string, ms = 8000) => {
    const end = Date.now() + ms;
    while (!log.includes(text)) {
      if (Date.now() > end)
        throw new Error(
          `Timed out waiting for terminal text of ${text.length} characters`,
        );
      await sleep(20);
    }
  };
  const match = async () => {
    const end = Date.now() + 10_000;
    for (;;) {
      const found = /http:\/\/(127\.0\.0\.1:(\d+))\/#([A-Za-z0-9_-]{43})/.exec(log);
      if (found) return found;
      if (done || Date.now() > end) throw new Error("The agent printed no link");
      await sleep(20);
    }
  };
  let answered = 0;
  const answer = async (text: string) => {
    const end = Date.now() + 8000;
    while (log.split(PROMPT_TEXT).length - 1 <= answered) {
      if (Date.now() > end) throw new Error("No approval prompt appeared");
      await sleep(20);
    }
    answered++;
    pty.write(`${text}\r`);
  };
  const found = await match();
  const [link, host, port, token] = found as unknown as [string, string, string, string];
  return {
    dir,
    pid: pty.pid,
    link,
    token,
    host,
    port: Number(port),
    exited,
    hasExited: () => done,
    output: () => log,
    promptCount: () => log.split(PROMPT_TEXT).length - 1,
    waitFor,
    write: (data) => pty.write(data),
    async approve(mode) {
      await answer(mode);
    },
    async deny() {
      await answer("");
    },
    shellPids: () => childrenOf(pty.pid),
    expire: () => process.kill(pty.pid, "SIGUSR2"),
    stop,
  };
}

export function listeners(pids: number[]): string[] {
  if (!pids.length) return [];
  try {
    const out = execFileSync(
      "lsof",
      ["-nP", "-a", "-p", pids.join(","), "-i", "-F", "Pn"],
      {
        encoding: "utf8",
      },
    );
    return out
      .split("\n")
      .filter((line) => line[0] === "n" || line[0] === "P")
      .map((line) => line.slice(1));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw error;
    return [];
  }
}
