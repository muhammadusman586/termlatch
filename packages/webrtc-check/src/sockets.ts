import { execFileSync } from "node:child_process";
import { chromium, webkit } from "playwright-core";
import { runPage } from "./series.ts";
import { startServer } from "./server.ts";

interface Socket {
  command: string;
  pid: string;
  proto: string;
  name: string;
}

function snapshot(): Socket[] {
  let out = "";
  try {
    out = execFileSync("lsof", ["-nP", "-i", "-F", "pcPn"], { encoding: "utf8" });
  } catch (error) {
    out = (error as { stdout?: string }).stdout ?? "";
  }
  const sockets: Socket[] = [];
  let pid = "";
  let command = "";
  let proto = "";
  for (const line of out.split("\n")) {
    const tag = line[0];
    const value = line.slice(1);
    if (tag === "p") pid = value;
    else if (tag === "c") command = value;
    else if (tag === "P") proto = value;
    else if (tag === "n") sockets.push({ command, pid, proto, name: value });
  }
  return sockets;
}

const key = (s: Socket) => `${s.pid} ${s.proto} ${s.name}`;

const relevant = (s: Socket, agentPid: number) =>
  s.pid === String(agentPid) ||
  /^(chrome-headless|Chromium|com\.apple\.WebKit)/.test(s.command);

export async function observe(
  browserName: "chromium" | "webkit",
  bindAddress: string | null,
): Promise<{ added: Socket[]; agentPid: number }> {
  const server = await startServer(bindAddress);
  const browser = await (browserName === "webkit" ? webkit : chromium).launch();
  try {
    const page = await browser.newPage();
    let during: Socket[] = [];
    await page.exposeFunction("captureSockets", () => {
      during = snapshot();
    });
    await page.goto(`http://127.0.0.1:${server.port}/`);
    const before = new Set(snapshot().map(key));
    const result = await runPage(page, 0);
    if (result.error) throw new Error(result.error);
    return {
      added: during.filter((s) => !before.has(key(s)) && relevant(s, process.pid)),
      agentPid: process.pid,
    };
  } finally {
    await Promise.all([browser.close(), server.close()]);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const browserName of ["chromium", "webkit"] as const) {
    for (const bind of [null, "127.0.0.1"]) {
      const { added, agentPid } = await observe(browserName, bind);
      console.log(
        `\n${browserName} agent bindAddress=${bind ?? "unset"} (agent pid ${agentPid})`,
      );
      for (const s of added) {
        console.log(`  ${s.command}[${s.pid}] ${s.proto} ${s.name}`);
      }
    }
  }
  process.exit(0);
}
