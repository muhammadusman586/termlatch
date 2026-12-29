import { expect, type Page } from "@playwright/test";
import type { Mode } from "@termlatch/protocol";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "../../agent/src/server.ts";
import { test as base } from "./setup.js";

const dist = join(import.meta.dirname, "../dist");

type Local = {
  link: string;
  home: string;
  read(name: string): string;
  finished: Promise<void>;
  stopped(): boolean;
  stop(): void;
};

declare global {
  interface Window {
    sockets: WebSocket[];
    sent: (string | number)[];
    held: (() => void)[] | undefined;
    cuts: number | undefined;
  }
}

export const test = base.extend<{ local: (mode: Mode) => Promise<Local> }>({
  local: async ({ page, problems }, use) => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), "termlatch-local-")));
    writeFileSync(join(home, ".bashrc"), 'cd "$HOME"\nset +o emacs\nPS1="ready>"\n');
    const { env } = process;
    process.env = { ...env, SHELL: "/bin/bash", HOME: home };
    const agents: Local[] = [];
    await watchSockets(page);
    await use(async (mode) => {
      const { promise: finished, resolve } = Promise.withResolvers<void>();
      let over = false;
      const { link, stop } = await serve(
        dist,
        async () => mode,
        () => {
          over = true;
          resolve();
        },
      );
      const read = (name: string) => {
        try {
          return readFileSync(join(home, name), "utf8");
        } catch {
          return "";
        }
      };
      const agent = { link, home, read, finished, stop, stopped: () => over };
      agents.push(agent);
      return agent;
    });
    for (const agent of agents) {
      agent.stop();
      await agent.finished;
    }
    process.env = env;
    allowDrops(problems);
    rmSync(home, { recursive: true, force: true });
  },
});

export function allowDrops(problems: string[]): void {
  const dropped = /WebSocket|can.t establish a connection|was interrupted/;
  problems.splice(0, problems.length, ...problems.filter((text) => !dropped.test(text)));
}

export const watchSockets = (page: Page) =>
  page.addInitScript(() => {
    window.sockets = [];
    window.sent = [];
    window.WebSocket = class extends WebSocket {
      constructor(url: string | URL) {
        super(url);
        window.sockets.push(this);
        window.sent.push("open");
        this.addEventListener("open", () => {
          if (!window.cuts) return;
          window.cuts -= 1;
          this.close();
        });
        this.addEventListener("message", ({ data }) => {
          if (typeof data === "string" && data.includes('"grant"'))
            window.sent.push("grant");
        });
      }
      override send(data: string | ArrayBufferView<ArrayBuffer>) {
        window.sent.push(typeof data === "string" ? data : data.byteLength);
        const isAck = typeof data === "string" && data.includes('"ack"');
        if (isAck && window.held) window.held.push(() => super.send(data));
        else super.send(data);
      }
    };
  });

export const drop = (page: Page) => page.evaluate(() => window.sockets.at(-1)!.close());

export const holdAcks = (page: Page) => page.addInitScript(() => (window.held = []));

export const release = (page: Page) =>
  page.evaluate(() => {
    const held = window.held ?? [];
    window.held = undefined;
    held.forEach((send) => send());
  });

export const shows = (page: Page, name: string) =>
  expect(page.locator("html")).toHaveAttribute("data-scene", name);

export const run = async (page: Page, command: string) => {
  await page.keyboard.type(command);
  await page.keyboard.press("Enter");
};

export const beforeGrants = (page: Page) =>
  page.evaluate(() => {
    let waiting = false;
    return window.sent.filter((item) => {
      if (item === "open") waiting = true;
      if (item === "grant") waiting = false;
      return waiting && (typeof item === "number" || item.includes('"resize"'));
    });
  });

export const kept = (page: Page) =>
  page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open("termlatch", 1);
      request.onupgradeneeded = () =>
        request.result.createObjectStore("keys", { keyPath: "id" });
      request.onsuccess = () => resolve(request.result);
    });
    const keys = await new Promise<{ id: string; key: CryptoKey }[]>((resolve) => {
      const request = db.transaction("keys").objectStore("keys").getAll();
      request.onsuccess = () => resolve(request.result);
    });
    db.close();
    return {
      tab: sessionStorage.length,
      keys: keys.map(({ id }) => id),
      extractable: keys.some(({ key }) => key?.extractable),
    };
  });
