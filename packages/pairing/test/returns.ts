import { createServer } from "node:http";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { WebSocketServer, type WebSocket } from "ws";
import { build } from "esbuild";
import type { Browser, Page } from "playwright-core";
import { beforeAll, expect, it, onTestFinished, vi } from "vitest";
import { parseSignal, type ReturnRecord } from "@termlatch/protocol";
import { frame, open } from "../src/wire.ts";
import {
  description,
  transcript,
  verifySignature,
  rotate,
  signingKey,
  verifier,
} from "../src/transcript.ts";
import { returnPeer } from "../src/return-mac.ts";
import type { Fault } from "./return-page.ts";

declare global {
  interface Window {
    trial: typeof import("./return-page.ts");
  }
}

async function relay(race = false) {
  const server = createServer((_, res) => {
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end("<!doctype html>");
  });
  const sockets = new WebSocketServer({ server, path: "/signal" });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    for (const ws of sockets.clients) ws.terminate();
    sockets.close();
    server.close();
    server.closeAllConnections();
  });
  const address = server.address();
  if (!address || typeof address === "string") throw Error("No listener");
  const rooms: {
    agent: WebSocket;
    room: string;
    body: string;
    offers: { ws: WebSocket; raw: string }[];
    answers: number;
  }[] = [];
  sockets.on("connection", (ws) => {
    let room: (typeof rooms)[number] | undefined;
    ws.on("message", (raw) => {
      const msg = parseSignal(raw.toString());
      if (msg?.t === "return-register") {
        room = { agent: ws, room: msg.room, body: msg.body, offers: [], answers: 0 };
        rooms.push(room);
        ws.send(frame({ t: "registered" }));
      } else if (msg?.t === "return-join") {
        room = rooms.find(
          (item) =>
            item.room === msg.room &&
            item.agent.readyState === 1 &&
            (!item.offers.length || race),
        );
        if (!room) return ws.close();
        ws.send(frame({ t: "challenge", body: room.body }));
      } else if (room && msg?.t === "offer") {
        room.offers.push({ ws, raw: raw.toString() });
        if (race && room.offers.length < 2) return;
        for (const item of room.offers) room.agent.send(item.raw);
        if (race) room.agent.send(room.offers[0]!.raw);
      } else if (room && msg?.t === "answer") {
        room.answers++;
        room.offers[0]!.ws.send(raw.toString());
      }
    });
  });
  return { origin: "http://127.0.0.1:" + address.port, rooms };
}

let bundle: string;
async function fixture(browser: Browser, race = false) {
  const hub = await relay(race);
  const context = await browser.newContext();
  onTestFinished(() => context.close());
  async function tab(display: (code: string) => void = () => {}) {
    const page = await context.newPage();
    await page.goto(hub.origin);
    await page.addScriptTag({ content: bundle });
    await page.exposeFunction("display", display);
    return page;
  }
  const page = await tab();
  const phone = await page.evaluate(() => window.trial.prepareKey());
  return { ...hub, page, tab, phone };
}
async function begin(page: Page, record: ReturnRecord, fault: Fault) {
  await page.evaluate(({ record, fault }) => window.trial.begin(record, fault), {
    record,
    fault,
  });
}
async function blocked(page: Page) {
  await page.waitForFunction(() => window.trial.seen.blocked, null, { timeout: 6000 });
}
const seen = (page: Page) => page.evaluate(() => window.trial.seen);
async function peers(browser: Browser, race = false) {
  const f = await fixture(browser, race);
  const pair = await signingKey();
  const phone = await verifier(f.phone);
  const record = rotate({
    origin: f.origin,
    mode: "type",
    phone: f.phone,
    mac: pair.publicKey,
  });
  const prompt = vi.fn(() => new Promise<string>(() => {}));
  const approved = vi.fn(),
    receive = vi.fn();
  async function start() {
    const stopped = Promise.withResolvers<void>();
    const n = f.rooms.length;
    const peer = returnPeer(record, pair.key, phone, Date.now() + 60000, prompt, {
      eligible: () => true,
      approved,
      receive,
      lost: vi.fn(),
      stop() {
        peer.close();
        stopped.resolve();
      },
    });
    onTestFinished(() => peer.close());
    await vi.waitFor(() => expect(f.rooms.length).toBe(n + 1));
    return { done: stopped.promise };
  }
  return { ...f, prompt, approved, receive, record, start };
}

export function returnCases(browser: () => Browser) {
  beforeAll(async () => {
    bundle = (
      await build({
        entryPoints: [fileURLToPath(new URL("./return-page.ts", import.meta.url))],
        bundle: true,
        write: false,
        format: "iife",
        globalName: "trial",
      })
    ).outputFiles[0]!.text;
  });
  it("rejects a genuine proof from another verified connection with identical keys and ticket", async () => {
    const f = await peers(browser());
    await f.start();
    await begin(f.page, f.record, "proof");
    await blocked(f.page);
    const second = await f.tab();
    const stopped = await f.start();
    await begin(second, f.record, "proof");
    await blocked(second);
    const proof = await f.page.evaluate(() => window.trial.heldFrame());
    await f.page.evaluate((raw) => window.trial.deliver(raw), proof);
    await f.page.waitForFunction(() => window.trial.seen.code === 1);
    await second.evaluate((raw) => window.trial.deliver(raw), proof);
    await stopped.done;
    expect(f.prompt).toHaveBeenCalledOnce();
    expect(await seen(second)).toMatchObject({ code: 0, frames: 0, grant: 0 });
    expect(f.approved).not.toHaveBeenCalled();
    expect(f.receive).not.toHaveBeenCalled();
  }, 15000);
  it("ends the reserved peer on an extra data channel before proof", async () => {
    const f = await peers(browser());
    const stopped = await f.start();
    await begin(f.page, f.record, "extra");
    await blocked(f.page);
    await f.page.evaluate(() => window.trial.extra());
    await stopped.done;
    expect(f.prompt).not.toHaveBeenCalled();
    expect(await seen(f.page)).toMatchObject({ code: 0, frames: 0, grant: 0 });
  }, 15000);
  it("reserves once under simultaneous signed offers and never transfers to the losing tab", async () => {
    const f = await peers(browser(), true);
    const stopped = await f.start();
    const second = await f.tab();
    const pages = [f.page, second];
    await Promise.all(pages.map((page) => begin(page, f.record, "none")));
    await vi.waitFor(() => expect(f.prompt).toHaveBeenCalledOnce(), { timeout: 6000 });
    const room = f.rooms[0]!;
    expect(room.offers.length).toBe(2);
    const descriptions = new Set<string>();
    const key = Buffer.from(f.record.key, "base64url");
    const challenge = await open(key, f.record.r, room.body);
    for (const { raw } of room.offers) {
      const msg = parseSignal(raw);
      if (msg?.t !== "offer") throw Error("Expected offer");
      const offer = await open(key, f.record.r, msg.body);
      if (offer?.kind !== "return-offer" || offer.a !== challenge?.a)
        throw Error("Wrong challenge");
      const fields = await description(offer.sdp);
      descriptions.add(fields[0]);
      const data = await transcript(f.record, offer.a, {
        kind: "offer",
        b: offer.b,
        seq: offer.seq,
        offer: fields,
      });
      expect(await verifySignature(await verifier(f.phone), data, offer.signature)).toBe(
        true,
      );
    }
    expect(descriptions.size).toBe(2);
    expect(room.answers).toBe(1);
    await vi.waitFor(
      async () =>
        expect(
          (await Promise.all(pages.map(seen))).filter((s) => s.code === 1),
        ).toHaveLength(1),
      { timeout: 3000 },
    );
    const winner = (await seen(f.page)).code ? f.page : second;
    const loser = winner === f.page ? second : f.page;
    await winner.evaluate(() => window.trial.disconnect());
    await stopped.done;
    expect(f.prompt).toHaveBeenCalledOnce();
    expect(f.approved).not.toHaveBeenCalled();
    expect(room.answers).toBe(1);
    expect(await seen(loser)).toMatchObject({ code: 0, frames: 0, replay: 0, grant: 0 });
  }, 15000);
}
