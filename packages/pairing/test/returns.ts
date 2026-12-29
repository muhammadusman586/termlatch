import { createSocket } from "node:dgram";
import { attended } from "../../../apps/agent/src/attended.ts";
import type { Shell } from "../../../apps/agent/src/shell.ts";
import { readReturn, returnFrame, MAX_FRAME_BYTES } from "@termlatch/protocol";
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
    forwardPort: (port: number) => Promise<number>;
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

async function session(browser: Browser) {
  const f = await fixture(browser);
  const control = new AbortController();
  const approval = Promise.withResolvers<string>();
  const prompt = vi.fn(() => approval.promise);
  const code = Promise.withResolvers<string>();
  const page = await f.tab(code.resolve);
  const first = Promise.withResolvers<ReturnRecord>();
  const notices: string[] = [];
  let output!: Parameters<Shell["onOutput"]>[0];
  const shell: Shell = {
    onOutput(fn) {
      output = fn;
    },
    onExit() {},
    stop: vi.fn(async () => {}),
    pause: vi.fn(),
    resume: vi.fn(),
    resize: vi.fn(),
    write: vi.fn(),
  };
  const owner = attended(
    f.origin,
    "type",
    {
      signal: control.signal,
      close: () => control.abort(),
      send(data) {
        const msg = readReturn(data);
        if (msg?.t === "replace") first.resolve(msg.record);
      },
    },
    () => shell,
    prompt,
    (text) => notices.push(text),
  );
  onTestFinished(owner.stop);
  owner.receive(returnFrame({ v: 1, t: "key", phone: f.phone }));
  const record = await first.promise;
  owner.receive(
    await f.page.evaluate((value) => window.trial.save(value, () => true), record),
  );
  for (let seq = 1; seq <= 33; seq++) {
    output(Buffer.alloc(MAX_FRAME_BYTES, seq));
    owner.receive(JSON.stringify({ t: "ack", epoch: 1, seq }));
  }
  control.abort();
  await vi.waitFor(() => expect(f.rooms.length).toBe(1), { timeout: 3000 });
  async function approve(fault: Fault) {
    await begin(page, record, fault);
    approval.resolve(await code.promise);
  }
  async function ended() {
    await owner.done;
    expect(shell.stop).toHaveBeenCalledOnce();
    expect(shell.write).not.toHaveBeenCalled();
    expect(shell.resume).not.toHaveBeenCalled();
    expect(notices.some((text) => text.startsWith("Phone returned"))).toBe(false);
    expect(prompt).toHaveBeenCalledOnce();
  }
  async function refuseBoth() {
    const pending = await page.evaluate(() => window.trial.replacement());
    if (!pending || pending.generation !== 2) throw Error("No replacement");
    await vi.waitFor(() =>
      expect(f.rooms.every((room) => room.agent.readyState === 3)).toBe(true),
    );
    const count = f.rooms.length;
    await Promise.all(
      [record, pending].map(async (value) => {
        const retry = await f.tab();
        await begin(retry, value, "none");
        await retry.waitForFunction(() => window.trial.seen.closed, null, {
          timeout: 3000,
        });
        expect(await seen(retry)).toMatchObject({
          code: 0,
          frames: 0,
          grant: 0,
          replay: 0,
        });
      }),
    );
    expect(f.rooms.length).toBe(count);
    expect(prompt).toHaveBeenCalledOnce();
  }
  return {
    ...f,
    record,
    owner,
    shell,
    notices,
    code,
    approval,
    approve,
    ended,
    refuseBoth,
    page,
  };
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
    await f.page.waitForFunction(() => window.trial.seen.closed);
    const next = await f.page.evaluate(async () => {
      const retry = window.trial.tryReturn();
      return [await retry.done, retry.canRetry, retry.deadline];
    });
    expect(next).toEqual(["failed", false, 0]);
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
  it.each([
    "replace",
    "saved",
    "replay",
    "window1",
    "window2",
    "final-ack",
    "granted",
  ] as const)(
    "ends the shell and rejects both generations after a cut at %s",
    async (fault) => {
      const f = await session(browser());
      await f.approve(fault);
      await blocked(f.page);
      if (fault === "saved" || fault === "granted")
        await f.page.evaluate(() => window.trial.disconnect());
      await f.ended();
      const state = await seen(f.page);
      expect(state.frames).toBe(
        {
          replace: 0,
          saved: 0,
          replay: 0,
          window1: 16,
          window2: 32,
          "final-ack": 33,
          granted: 33,
        }[fault],
      );
      expect(state.replay).toBe(fault === "replace" || fault === "saved" ? 0 : 1);
      await f.refuseBoth();
    },
    20000,
  );

  it("opens one fresh window only after the Mac accepts the grant receipt and rejects both generations at expiry", async () => {
    const f = await session(browser());
    await f.approve("none");
    await vi.waitFor(() => expect(f.shell.resume).toHaveBeenCalledOnce(), {
      timeout: 6000,
    });
    expect(await seen(f.page)).toMatchObject({ frames: 33, grant: 1 });
    await f.page.evaluate(() => window.trial.disconnect());
    await vi.waitFor(() => expect(f.rooms.length).toBe(2), { timeout: 3000 });
    expect(f.shell.stop).not.toHaveBeenCalled();
    const replacement = await f.page.evaluate(() => window.trial.replacement());
    if (!replacement) throw Error("No replacement");
    expect(f.rooms[1]!.room === replacement.r).toBe(true);
    const delayed = await f.tab();
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 61000);
    try {
      await begin(delayed, replacement, "none");
      await f.owner.done;
    } finally {
      clock.mockRestore();
    }
    expect(f.shell.stop).toHaveBeenCalledOnce();
    expect(f.rooms[1]!.answers).toBe(0);
    await f.refuseBoth();
  }, 20000);

  it.each(["phone", "Mac"] as const)(
    "refuses a paused %s waking after the owner prompt expires",
    async (side) => {
      const f = await session(browser());
      await begin(f.page, f.record, "none");
      const digits = await f.code.promise;
      if (side === "phone") await f.page.evaluate(() => window.trial.wakeLate());
      const clock =
        side === "Mac"
          ? vi.spyOn(Date, "now").mockReturnValue(Date.now() + 61000)
          : undefined;
      try {
        f.approval.resolve(digits);
        await f.ended();
      } finally {
        clock?.mockRestore();
      }
      expect(await seen(f.page)).toMatchObject({ frames: 0, replay: 0, grant: 0 });
    },
    15000,
  );
  it.each(["saved", "granted"] as const)(
    "rejects a delayed %s receipt on Mac wake before the timer runs",
    async (fault) => {
      const f = await session(browser());
      await f.approve(fault);
      await blocked(f.page);
      const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 61000);
      try {
        await f.page.evaluate(() => window.trial.deliver(window.trial.heldFrame()));
        await f.ended();
      } finally {
        clock.mockRestore();
      }
      expect((await seen(f.page)).frames).toBe(fault === "saved" ? 0 : 33);
      await f.refuseBoth();
    },
    15000,
  );
  it.each([false, true])(
    "lets an offline phone retry only inside its original window (expired %s)",
    async (expired) => {
      const f = await session(browser());
      await f.page.context().setOffline(true);
      const first = await f.page.evaluate(async (record) => {
        sessionStorage.setItem("termlatch-phone-v1", JSON.stringify(record));
        const attempt = window.trial.tryReturn();
        const end = await attempt.done;
        return { end, canRetry: attempt.canRetry, deadline: attempt.deadline };
      }, f.record);
      expect(first.end).toBe("failed");
      expect(first.canRetry).toBe(true);
      expect(f.rooms[0]!.offers).toHaveLength(0);
      await f.page.context().setOffline(false);
      const second = await f.page.evaluate((expired) => {
        if (expired) window.trial.wakeLate();
        const retry = window.trial.tryReturn();
        return retry.deadline;
      }, expired);
      expect(second).toBe(first.deadline);
      if (expired) {
        await f.page.waitForFunction(() => window.trial.seen.closed);
        expect(f.rooms[0]!.offers.length).toBe(0);
        expect(f.notices.length).toBe(1);
      } else {
        await f.code.promise;
        expect(f.rooms[0]!.offers.length).toBe(1);
      }
    },
    15000,
  );
  it("reports the Mac seconds left at proof, without restarting at sixty", async () => {
    const f = await session(browser());
    await begin(f.page, f.record, "proof");
    await blocked(f.page);
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 12000);
    try {
      await f.page.evaluate(() => window.trial.deliver(window.trial.heldFrame()));
      await f.code.promise;
      const { seconds } = await seen(f.page);
      expect(seconds).toBeGreaterThan(0);
      expect(seconds).toBeLessThanOrEqual(48);
    } finally {
      clock.mockRestore();
    }
  }, 15000);
  it("detaches when only the Mac loses inbound packets and the phone still receives heartbeats", async () => {
    const f = await session(browser());
    const path = createSocket("udp4");
    path.bind(0, "127.0.0.1");
    await once(path, "listening");
    onTestFinished(() => {
      path.close();
    });
    let mac = 0,
      phone = 0,
      drop = false,
      discarded = 0,
      received = 0;
    path.on("message", (packet, from) => {
      if (from.address !== "127.0.0.1" || !mac) return;
      if (from.port === mac) {
        if (phone) path.send(packet, phone, "127.0.0.1");
        return;
      }
      if (!phone) phone = from.port;
      if (phone !== from.port) return;
      if (drop) {
        discarded++;
        return;
      }
      received++;
      path.send(packet, mac, "127.0.0.1");
    });
    await f.page.exposeFunction("forwardPort", (port: number) => {
      if (!Number.isInteger(port) || port < 1024 || port > 65535 || mac)
        throw Error("Invalid test port");
      mac = port;
      return path.address().port;
    });
    await f.page.evaluate(() => {
      const native: (
        this: RTCPeerConnection,
        description: RTCSessionDescriptionInit,
      ) => Promise<void> = RTCPeerConnection.prototype.setRemoteDescription;
      RTCPeerConnection.prototype.setRemoteDescription = async function (description) {
        const sdp = description.sdp;
        const candidate = sdp?.match(/^a=candidate:.* 127\.0\.0\.1 (\d+) typ host.*$/m);
        if (!candidate || !sdp) throw Error("Expected loopback answer");
        const port = await window.forwardPort(Number(candidate[1]));
        return native.call(this, {
          ...description,
          sdp: sdp.replace(
            candidate[0],
            candidate[0].replace(" " + candidate[1] + " typ", " " + port + " typ"),
          ),
        });
      };
    });
    await f.approve("partition");
    await vi.waitFor(() => expect(f.shell.resume).toHaveBeenCalledOnce(), {
      timeout: 6000,
    });
    expect(received).toBeGreaterThan(0);
    drop = true;
    await f.page.waitForFunction(() => window.trial.seen.pulses > 0, null, {
      timeout: 8000,
    });
    expect((await seen(f.page)).closed).toBe(false);
    await vi.waitFor(() => expect(f.rooms.length).toBe(2), { timeout: 8000 });
    expect(discarded).toBeGreaterThan(0);
    expect(f.shell.pause).toHaveBeenCalledTimes(2);
    drop = false;
    f.owner.stop();
    await f.owner.done;
    expect(f.shell.stop).toHaveBeenCalledOnce();
    expect(f.shell.write).not.toHaveBeenCalled();
    await f.refuseBoth();
  }, 30000);
}
