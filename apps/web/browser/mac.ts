import { expect, type Page } from "@playwright/test";
import { globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
const dist = join(import.meta.dirname, "../dist");
const types: Record<string, string> = {
  ".css": "text/css",
  ".html": "text/html",
  ".js": "text/javascript",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

type Files = Map<string, string | Buffer>;
type Mac = {
  link: string;
  home: string;
  shells: ReturnType<typeof startShell>[];
  agent: ReturnType<typeof startRtcTerminal>;
  answer(): void;
};
type Answers = { code?: string; mode: string; hold?: "code" | "mode" };
type Pair = (answers: Answers, page: Page) => Promise<Mac>;
type Site = "logic" | "page";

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
        "font-src 'self'",
        "img-src 'self'",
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

function built(): Files {
  const paths = globSync("**/*.*", { cwd: dist });
  return new Map(paths.map((path) => [`/${path}`, readFileSync(join(dist, path))]));
}

export function openLink(start: (show: (link: string) => void) => Mac["agent"]) {
  const link = Promise.withResolvers<string>();
  const agent = start(link.resolve);
  void agent.done.then(() =>
    link.reject(
      new Error(`The link was refused or ended before it was shown (${agent.ending})`),
    ),
  );
  return { agent, link: link.promise };
}

export const test = base.extend<
  { pair: Pair; local: string },
  { files: Files; site: Site }
>({
  site: ["logic", { option: true, scope: "worker" }],
  files: [
    async ({ site }, use) => use(site === "page" ? built() : await bundle()),
    { scope: "worker" },
  ],
  local: async ({ files }, use) => {
    const { origin, stop } = await listen(files);
    await use(origin);
    await stop();
  },
  pair: async ({ local: origin, problems }, use) => {
    const home = mkdtempSync(join(tmpdir(), "termlatch-page-"));
    writeFileSync(join(home, ".bashrc"), 'cd "$HOME"\nPS1="ready>"\n');
    const { env } = process;
    process.env = { ...env, SHELL: "/bin/bash", HOME: home };
    const agents: Mac["agent"][] = [];
    await use(async ({ code, mode, hold }, page) => {
      const held = Promise.withResolvers<void>();
      const shells: Mac["shells"] = [];
      const { agent, link } = openLink((show) =>
        startRtcTerminal(
          origin,
          show,
          async (step, signal) => {
            signal.addEventListener("abort", () => held.resolve());
            if (step === hold) await held.promise;
            return step === "mode" ? mode : (code ?? (await shownCode(page)));
          },
          (size) => {
            const shell = startShell(size);
            shells.push(shell);
            return shell;
          },
        ),
      );
      agents.push(agent);
      return { link: await link, home, shells, agent, answer: held.resolve };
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
  let code: string | null | undefined;
  await expect
    .poll(async () => {
      code = await page.evaluate(() => {
        const state = window.states?.find((item) => item.name === "code");
        if (state?.name === "code") return state.code;
        return document.querySelector("#caps")?.textContent;
      });
      return code;
    })
    .toMatch(/^\d{4}$/);
  return code!;
}
