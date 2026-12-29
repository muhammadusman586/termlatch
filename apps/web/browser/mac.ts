import { expect, type Page } from "@playwright/test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { build, type Rolldown } from "vite";
import { startRtcTerminal } from "../../agent/src/rtc.ts";
import { startShell } from "../../agent/src/shell.ts";
import { local } from "../../signalling/local.ts";
import { test as base } from "./setup.js";

const root = join(import.meta.dirname, "pairing-page");
const types: Record<string, string> = {
  ".css": "text/css",
  ".html": "text/html",
  ".js": "text/javascript",
};

type Files = Map<string, string | Buffer>;
type Mac = {
  link: string;
  home: string;
  shells: ReturnType<typeof startShell>[];
  agent: ReturnType<typeof startRtcTerminal>;
};
type Pair = (
  answers: { code?: string; mode: string; hold?: boolean },
  page: Page,
) => Promise<Mac>;

async function listen(files: Files): Promise<{ origin: string; stop(): Promise<void> }> {
  const signalling = await local();
  const server = createServer((request, response) => {
    const path = request.url === "/" ? "/index.html" : request.url!;
    const body = files.get(path);
    response.writeHead(body === undefined ? 404 : 200, {
      "content-type": types[extname(path)] ?? "text/plain",
      "content-security-policy": [
        "default-src 'none'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        `connect-src ws://${request.headers.host}/signal`,
      ].join("; "),
    });
    response.end(body);
  });
  server.on("upgrade", (request, socket) => {
    const upstream = connect(Number(new URL(signalling.origin).port), "127.0.0.1");
    const { rawHeaders: raw } = request;
    const headers = raw.flatMap((name, i) => (i % 2 ? [] : [`${name}: ${raw[i + 1]}`]));
    upstream.write([`GET ${request.url} HTTP/1.1`, ...headers, "", ""].join("\r\n"));
    upstream.on("error", () => socket.destroy());
    socket.on("error", () => upstream.destroy());
    socket.pipe(upstream).pipe(socket);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    stop: async () => {
      server.closeAllConnections();
      server.close();
      await signalling.stop();
    },
  };
}

async function bundle(): Promise<Files> {
  const { output } = (await build({
    root,
    configFile: false,
    logLevel: "error",
    build: { write: false, assetsInlineLimit: 0, modulePreload: { polyfill: false } },
  })) as Rolldown.RolldownOutput;
  return new Map(
    output.map((file) => [
      `/${file.fileName}`,
      file.type === "chunk" ? file.code : Buffer.from(file.source),
    ]),
  );
}

export const test = base.extend<{ pair: Pair }, { local: string }>({
  local: [
    async ({}, use) => {
      const { origin, stop } = await listen(await bundle());
      await use(origin);
      await stop();
    },
    { scope: "worker" },
  ],
  pair: async ({ local: origin, problems }, use) => {
    const home = mkdtempSync(join(tmpdir(), "termlatch-page-"));
    writeFileSync(join(home, ".bashrc"), 'cd "$HOME"\nPS1="ready>"\n');
    const { env } = process;
    process.env = { ...env, SHELL: "/bin/bash", HOME: home };
    const agents: Mac["agent"][] = [];
    await use(async ({ code, mode, hold }, page) => {
      const link = Promise.withResolvers<string>();
      const shells: Mac["shells"] = [];
      const agent = startRtcTerminal(
        origin,
        link.resolve,
        async (step, signal) => {
          if (hold) await new Promise((done) => signal.addEventListener("abort", done));
          return step === "mode" ? mode : (code ?? (await shownCode(page)));
        },
        (size) => {
          const shell = startShell(size);
          shells.push(shell);
          return shell;
        },
      );
      agents.push(agent);
      return { link: await link.promise, home, shells, agent };
    });
    for (const agent of agents) {
      agent.revoke();
      await agent.done;
    }
    process.env = env;
    const closing = /^Error sending .+ through RTCDataChannel\.$/;
    problems.splice(
      0,
      problems.length,
      ...problems.filter((text) => !closing.test(text)),
    );
    rmSync(home, { recursive: true, force: true });
  },
});

export async function shownCode(page: Page): Promise<string> {
  let code: string | undefined;
  await expect
    .poll(async () => {
      code = await page.evaluate(() => {
        const state = window.states.find((item) => item.name === "code");
        return state?.name === "code" ? state.code : undefined;
      });
      return code;
    })
    .toMatch(/^\d{4}$/);
  return code!;
}
