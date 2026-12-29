import { returnCases } from "./returns.ts";
import { readFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join as pathJoin } from "node:path";
import { tmpdir } from "node:os";
import { startRtcTerminal } from "../../../apps/agent/src/rtc.ts";
import { startShell } from "../../../apps/agent/src/shell.ts";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi, onTestFinished } from "vitest";
import { chromium, webkit, type Browser, type Page } from "playwright-core";
import rtc from "node-datachannel";
import { local } from "../../../apps/signalling/local.ts";
import { startMac } from "../src/mac.ts";
import type { Outcome } from "../src/browser.ts";
import { parseLink, makeLink } from "../src/wire.ts";
import { MAX_INPUT_BYTES, parseSignal } from "@termlatch/protocol";
import type { Prompt } from "../src/approval.ts";

let script: string;
beforeAll(async () => {
  const result = await build({
    entryPoints: [fileURLToPath(new URL("../src/browser.ts", import.meta.url))],
    bundle: true,
    write: false,
    globalName: "phone",
    format: "iife",
  });
  script = result.outputFiles[0]!.text;
});
afterAll(() => rtc.cleanup());

declare global {
  interface Window {
    phone: typeof import("../src/browser.ts");
    display: (value: string) => void;
    submitLate: () => void;
    cancel: AbortController;
    grants: { epoch: number; mode: string }[];
    transport: ReturnType<typeof window.phone.connectTerminal>;
    bytes: number;
    accepted: number;
    closedByMac: boolean;
    resized: boolean;
  }
}

async function setup(browser: Browser, origin: string, onCode: (code: string) => void) {
  const page = await browser.newPage();
  await page.goto(origin + "/");
  await page.addScriptTag({ content: script });
  await page.exposeFunction("display", onCode);
  onTestFinished(() => page.close());
  return page;
}

function join(page: Page, link: string): Promise<Outcome> {
  return page.evaluate((value) => {
    history.replaceState(null, "", value);
    window.cancel = new AbortController();
    window.accepted = 0;
    return window.phone.pairPhone(window.display, window.cancel.signal, undefined, () => {
      window.accepted++;
    });
  }, link);
}

async function invite(origin: string, prompt: Prompt) {
  const ready = Promise.withResolvers<string>();
  const mac = startMac(origin, ready.resolve, prompt);
  onTestFinished(() => mac.stop());
  const link = await ready.promise;
  return { mac, link };
}

describe.each(["chromium", "webkit"] as const)("%s pairing", (name) => {
  const engine = name === "webkit" ? webkit : chromium;
  let browser: Browser;
  returnCases(() => browser);
  let runtime: Awaited<ReturnType<typeof local>>;
  beforeAll(async () => {
    runtime = await local();
    browser = await engine.launch();
  }, 30000);
  afterAll(async () => {
    await browser?.close();
    await runtime?.stop();
  });

  it("exchanges fixed text after fingerprint, code and mode checks without exposing secrets", async () => {
    const code = Promise.withResolvers<string>();
    const page = await setup(browser, runtime.origin, code.resolve);
    const { mac, link } = await invite(runtime.origin, async (step) =>
      step === "code" ? code.promise : "view",
    );
    const key = link.split(".").at(-1)!;
    const visible: string[] = [];
    const traffic: string[] = [];
    page.on("console", (msg) => visible.push(msg.text()));
    page.on("request", (req) => visible.push(req.url()));
    page.on("websocket", (socket) => {
      visible.push(socket.url());
      socket.on("framesent", (e) => traffic.push(e.payload.toString()));
      socket.on("framereceived", (e) => traffic.push(e.payload.toString()));
    });
    expect(await join(page, link)).toBe("view");
    expect(await mac.done).toBe("view");
    expect(await page.evaluate(() => location.hash === "")).toBe(true);
    const digits = await code.promise;
    expect(
      [...visible, ...traffic].some((item) => item.includes(link) || item.includes(key)),
    ).toBe(false);
    expect(
      visible.some((item) => item.replace(/127\.0\.0\.1:\d+/g, "").includes(digits)),
    ).toBe(false);
    expect(traffic.map((item) => parseSignal(item)?.t)).toEqual([
      "join",
      "challenge",
      "offer",
      "answer",
    ]);
    expect(traffic.some((item) => item.includes('"code"'))).toBe(false);
  }, 15000);

  it("rejects the wrong secret silently and then accepts a valid browser", async () => {
    const code = Promise.withResolvers<string>();
    const prompt = vi.fn<Prompt>(async (step) =>
      step === "code" ? code.promise : "type",
    );
    const { mac, link } = await invite(runtime.origin, prompt);
    const { r } = parseLink(link, runtime.origin)!;
    const page = await setup(browser, runtime.origin, code.resolve);
    expect(
      await join(
        page,
        makeLink(runtime.origin, r, crypto.getRandomValues(new Uint8Array(32))),
      ),
    ).toBe("failed");
    expect(prompt).not.toHaveBeenCalled();
    expect(await join(page, link)).toBe("type");
    expect(await mac.done).toBe("type");
  }, 15000);

  it("does not transfer approval between identically labelled phones", async () => {
    const arrived = Promise.withResolvers<string>();
    const reply = Promise.withResolvers<string>();
    const first = await setup(browser, runtime.origin, arrived.resolve);
    const displayed = vi.fn();
    const intended = await setup(browser, runtime.origin, displayed);
    for (const page of [first, intended])
      await page.evaluate(() => {
        document.title = "Phone";
      });
    const prompt = vi.fn<Prompt>(async () => reply.promise);
    const { mac, link } = await invite(runtime.origin, prompt);
    const wrongBrowser = join(first, link);
    await arrived.promise;
    expect(await join(intended, link)).toBe("busy");
    expect(displayed.mock.calls.length).toBe(0);
    reply.resolve("");
    expect(await wrongBrowser).toBe("failed");
    expect(await mac.done).toBeUndefined();
    expect(prompt.mock.calls.map(([step]) => step)).toEqual(["code"]);
    expect(await join(intended, link)).toBe("failed");
    const next = Promise.withResolvers<string>();
    displayed.mockImplementation(next.resolve);
    const fresh = await invite(runtime.origin, async (step) =>
      step === "code" ? next.promise : "view",
    );
    expect(await join(intended, fresh.link)).toBe("view");
    expect(await fresh.mac.done).toBe("view");
  }, 20000);

  it.each(["wrong code", "refusal", "timeout", "expiry", "disconnect"] as const)(
    "burns the reservation on %s and ignores late approval",
    async (reason) => {
      const code = Promise.withResolvers<string>();
      const pending = Promise.withResolvers<string>();
      const reached = Promise.withResolvers<void>();
      const page = await setup(browser, runtime.origin, code.resolve);
      const steps: string[] = [];
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        const { mac, link } = await invite(runtime.origin, async (step) => {
          steps.push(step);
          if (step === "code") {
            const observed = await code.promise;
            return reason === "wrong code"
              ? observed === "0000"
                ? "0001"
                : "0000"
              : observed;
          }
          reached.resolve();
          return pending.promise;
        });
        if (reason === "expiry") vi.setSystemTime(Date.now() + 299000);
        const result = join(page, link);
        if (reason !== "wrong code") {
          await reached.promise;
          await page.waitForFunction(() => window.accepted === 1);
          if (reason === "disconnect") {
            await page.evaluate(() => window.cancel.abort());
            expect(await mac.done).toBeUndefined();
          }
          if (reason === "timeout") vi.setSystemTime(Date.now() + 60000);
          if (reason === "expiry") vi.setSystemTime(Date.now() + 1000);
          pending.resolve(reason === "refusal" ? "" : "type");
        }
        expect(await result).toBe("failed");
        expect(await mac.done).toBeUndefined();
        expect(await page.evaluate(() => window.accepted)).toBe(
          reason === "wrong code" ? 0 : 1,
        );
        expect(steps).toEqual(reason === "wrong code" ? ["code"] : ["code", "mode"]);
        expect(await join(page, link)).toBe("failed");
      } finally {
        vi.useRealTimers();
      }
    },
    15000,
  );

  it("burns a wrong ready challenge before the Mac prompt", async () => {
    const displayed = vi.fn();
    const page = await setup(browser, runtime.origin, displayed);
    await page.evaluate(() => {
      const send = RTCDataChannel.prototype.send;
      Object.defineProperty(RTCDataChannel.prototype, "send", {
        value(this: RTCDataChannel, value: string) {
          const msg = JSON.parse(value);
          msg.b = "A".repeat(22);
          Reflect.apply(send, this, [JSON.stringify(msg)]);
        },
      });
    });
    const prompt = vi.fn<Prompt>(async () => "");
    const { mac, link } = await invite(runtime.origin, prompt);
    expect(await join(page, link)).toBe("failed");
    expect(await mac.done).toBeUndefined();
    expect(prompt).not.toHaveBeenCalled();
    expect(displayed.mock.calls.length).toBe(0);
  }, 15000);

  it("does not send ready or show a code for a different remote certificate", async () => {
    const displayed = vi.fn();
    const page = await setup(browser, runtime.origin, displayed);
    await page.evaluate(() => {
      Object.defineProperty(RTCDtlsTransport.prototype, "getRemoteCertificates", {
        value: () => [new ArrayBuffer(64)],
      });
    });
    const prompt = vi.fn<Prompt>(async () => "");
    const { mac, link } = await invite(runtime.origin, prompt);
    expect(await join(page, link)).toBe("failed");
    expect(await mac.done).toBeUndefined();
    expect(prompt).not.toHaveBeenCalled();
    expect(displayed.mock.calls.length).toBe(0);
  }, 15000);

  it.each(["wrong code", "storage failure"] as const)(
    "returns the same shell twice only after fresh approval and stops on %s",
    async (failure) => {
      const dir = mkdtempSync(pathJoin(tmpdir(), "termlatch-return-"));
      onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
      vi.stubEnv("SHELL", "/bin/bash");
      vi.stubEnv("HOME", dir);
      onTestFinished(() => {
        vi.unstubAllEnvs();
      });
      writeFileSync(pathJoin(dir, ".bashrc"), 'cd "$HOME"\nPS1="ready>"\n');
      const relay = await local();
      onTestFinished(() => relay.stop());
      const link = Promise.withResolvers<string>();
      let code = Promise.withResolvers<string>();
      let allow = Promise.withResolvers<string>();
      const page = await setup(browser, relay.origin, (value) => code.resolve(value));
      const notices: string[] = [];
      const opened = vi.fn(startShell);
      const mac = startRtcTerminal(
        relay.origin,
        link.resolve,
        async (step) => (step === "mode" ? "type" : allow.promise),
        opened,
        undefined,
        { notice: (text) => notices.push(text) },
      );
      onTestFinished(mac.revoke);
      await page.evaluate(
        (url) => {
          history.replaceState(null, "", url);
          window.accepted = 0;
          window.bytes = 0;
          window.transport = window.phone.connectTerminal(window.display, {
            enrolled() {
              window.accepted++;
            },
            binary(data) {
              window.bytes += data.length;
            },
            text() {},
            close() {
              window.closedByMac = true;
            },
          });
        },
        await link.promise,
      );
      allow.resolve(await code.promise);
      await page.waitForFunction(() => window.accepted && window.bytes > 0, null, {
        timeout: 5000,
      });
      const saved = await page.evaluate(() =>
        sessionStorage.getItem("termlatch-phone-v1"),
      );
      expect(!!saved).toBe(true);
      const clone = await setup(browser, relay.origin, () => {
        throw Error("Unexpected code");
      });
      const contact = vi.fn();
      clone.on("websocket", contact);
      expect(
        await clone.evaluate((raw) => {
          sessionStorage.setItem("termlatch-phone-v1", raw!);
          return window.phone.returnTerminal(window.display, {
            text() {},
            binary() {},
            close() {},
          }).done;
        }, saved),
      ).toBe("failed");
      expect(contact).not.toHaveBeenCalled();
      const traffic: string[] = [];
      page.on("console", (msg) => traffic.push(msg.text()));
      page.on("request", (req) => traffic.push(req.url()));
      page.on("websocket", (socket) => {
        traffic.push(socket.url());
        socket.on("framesent", (e) => traffic.push(e.payload.toString()));
        socket.on("framereceived", (e) => traffic.push(e.payload.toString()));
      });
      const shell = opened.mock.results[0]!.value as ReturnType<typeof startShell>;
      const write = vi.spyOn(shell, "write");
      for (let round = 1; round <= 3; round++) {
        code = Promise.withResolvers<string>();
        allow = Promise.withResolvers<string>();
        if (round === 2) mac.viewOnly();
        await page.reload();
        await page.addScriptTag({ content: script });
        await page.evaluate(() => {
          window.bytes = 0;
          window.grants = [];
          window.accepted = 0;
          let epoch = 0,
            seq = 0;
          function ack() {
            window.transport.send(JSON.stringify({ t: "ack", epoch, seq }));
          }
          window.transport = window.phone.returnTerminal(window.display, {
            binary(data) {
              window.bytes += data.length;
              seq++;
              ack();
            },
            text(raw) {
              const msg = JSON.parse(raw);
              if (msg.t === "replay") {
                window.accepted++;
                epoch = msg.epoch;
                seq = msg.seq;
                if (seq === msg.through) ack();
              }
              if (msg.t === "size") {
                seq++;
                ack();
              }
              if (msg.t === "grant") {
                window.grants.push(msg);
                const input = new Uint8Array(5);
                new DataView(input.buffer).setUint32(0, msg.epoch);
                input[4] = 3;
                window.transport.send(input);
              }
            },
            close() {
              window.closedByMac = true;
            },
          });
        });
        await vi.waitFor(async () =>
          expect(await page.evaluate(() => !!window.closedByMac)).toBe(false),
        );
        const digits = await Promise.race([
          code.promise,
          page
            .waitForFunction(() => window.closedByMac, null, { timeout: 7000 })
            .then(() => ""),
        ]);
        expect(digits.length, notices.join(",")).toBe(4);
        expect(
          await page.evaluate(() => [
            window.accepted,
            window.bytes,
            window.grants.length,
          ]),
        ).toEqual([0, 0, 0]);
        if (round === 3) {
          if (failure === "storage failure") {
            await page.evaluate(() => {
              Storage.prototype.setItem = () => {
                throw Error("Storage unavailable");
              };
            });
            allow.resolve(digits);
          } else allow.resolve(digits === "0000" ? "0001" : "0000");
          await mac.done;
          await page.waitForFunction(() => window.closedByMac);
          expect(
            await page.evaluate(() => [
              window.accepted,
              window.bytes,
              window.grants.length,
            ]),
          ).toEqual([0, 0, 0]);
          break;
        }
        allow.resolve(digits);
        await page.waitForFunction(
          () => window.grants.length === 1 && window.bytes > 0,
          null,
          { timeout: 5000 },
        );
        expect(await page.evaluate(() => window.grants[0]?.mode)).toBe(
          round === 1 ? "type" : "view",
        );
        await vi.waitFor(() =>
          expect(
            notices.filter((text) => text.startsWith("Phone returned")),
          ).toHaveLength(round),
        );
        const current = await page.evaluate(() =>
          sessionStorage.getItem("termlatch-phone-v1"),
        );
        for (const raw of [saved, current]) {
          const record = JSON.parse(raw!);
          expect(
            [...traffic, ...notices].some(
              (item) => item.includes(record.ticket) || item.includes(record.key),
            ),
          ).toBe(false);
        }
        expect(JSON.parse(current!).generation).toBe(round + 1);
        expect(opened).toHaveBeenCalledOnce();
        await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1));
      }
      mac.revoke();
      await mac.done;
    },
    30000,
  );

  it("waits for Mac confirmation and discards a late enrolment receipt", async () => {
    const relay = await local();
    onTestFinished(() => relay.stop());
    const code = Promise.withResolvers<string>(),
      link = Promise.withResolvers<string>();
    const page = await setup(browser, relay.origin, code.resolve);
    const notices: string[] = [];
    const shell = {
      pause: vi.fn(),
      resume: vi.fn(),
      write: vi.fn(),
      resize: vi.fn(),
      onExit: vi.fn(),
      onOutput: vi.fn(),
      stop: vi.fn(async () => {}),
    };
    const mac = startRtcTerminal(
      relay.origin,
      link.resolve,
      async (step) => (step === "code" ? code.promise : "view"),
      () => shell,
      undefined,
      { notice: (text) => notices.push(text) },
    );
    onTestFinished(mac.revoke);
    await page.evaluate(
      (url) => {
        history.replaceState(null, "", url);
        window.accepted = 0;
        const original = RTCDataChannel.prototype.send as (
          this: RTCDataChannel,
          data: string,
        ) => void;
        Object.defineProperty(RTCDataChannel.prototype, "send", {
          value(this: RTCDataChannel, data: string) {
            if (JSON.parse(data).t === "saved") {
              window.submitLate = () => original.call(this, data);
              return;
            }
            original.call(this, data);
          },
        });
        window.transport = window.phone.connectTerminal(window.display, {
          enrolled() {
            window.accepted++;
          },
          text() {},
          binary() {},
          close() {
            window.closedByMac = true;
          },
        });
      },
      await link.promise,
    );
    await page.waitForFunction(() => !!window.submitLate);
    expect(await page.evaluate(() => window.accepted)).toBe(0);
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 11000);
    try {
      await page.evaluate(() => window.submitLate());
      await vi.waitFor(
        () => expect(notices.some((text) => text.includes("unavailable"))).toBe(true),
        { timeout: 3000 },
      );
    } finally {
      clock.mockRestore();
    }
    await page.waitForFunction(
      () => !sessionStorage.getItem("termlatch-phone-v1"),
      null,
      { timeout: 3000 },
    );
    expect(await page.evaluate(() => [window.accepted, !!window.closedByMac])).toEqual([
      0,
      false,
    ]);
    await page.reload();
    await mac.done;
    expect(shell.stop).toHaveBeenCalledOnce();
  }, 15000);

  async function openTerminal(slow = false) {
    const localRoom = await local();
    onTestFinished(() => localRoom.stop());
    const dir = mkdtempSync(pathJoin(tmpdir(), "termlatch-rtc-"));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    vi.stubEnv("SHELL", "/bin/bash");
    vi.stubEnv("HOME", dir);
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
    writeFileSync(pathJoin(dir, ".bashrc"), 'cd "$HOME"\nPS1="ready>"\n');
    const code = Promise.withResolvers<string>();
    const link = Promise.withResolvers<string>();
    const page = await setup(browser, localRoom.origin, code.resolve);
    const opened = vi.fn(startShell);
    const allow = Promise.withResolvers<string>();
    const mac = startRtcTerminal(
      localRoom.origin,
      link.resolve,
      async (step) => (step === "code" ? code.promise : allow.promise),
      opened,
    );
    onTestFinished(mac.revoke);
    const url = await link.promise;
    await page.evaluate(
      ({ value, slow }) => {
        history.replaceState(null, "", value);
        let seq = 0;
        let reading = false;
        window.grants = [];
        window.bytes = 0;
        window.closedByMac = false;
        window.accepted = 0;
        window.transport = window.phone.connectTerminal(window.display, {
          accepted() {
            window.accepted++;
          },
          text(value) {
            const frame = JSON.parse(value);
            if (frame.t === "grant") window.grants.push(frame);
            if (frame.t === "size") window.resized = true;
          },
          binary(data) {
            window.bytes += data.byteLength;
            if (!slow) return;
            seq++;
            if (reading) return;
            reading = true;
            setTimeout(() => {
              reading = false;
              window.transport.send(
                JSON.stringify({ t: "ack", epoch: window.grants[0]!.epoch, seq }),
              );
            }, 50);
          },
          close() {
            window.closedByMac = true;
          },
        });
      },
      { value: url, slow },
    );
    await page.waitForFunction(() => window.accepted === 1);
    expect(opened).not.toHaveBeenCalled();
    expect(
      await page.evaluate(() => window.bytes === 0 && window.grants.length === 0),
    ).toBe(true);
    allow.resolve("type");
    await page.waitForFunction(() => window.grants.length === 1 && window.bytes > 0);
    expect(opened).toHaveBeenCalledOnce();
    const shell = opened.mock.results[0]!.value as ReturnType<typeof startShell>;
    const pauseShell = shell.pause;
    const pause = vi.spyOn(shell, "pause");
    const write = vi.spyOn(shell, "write");
    const stop = vi.spyOn(shell, "stop");
    const input = (command: string) =>
      page.evaluate((value) => {
        const data = new TextEncoder().encode(value);
        const frame = new Uint8Array(data.length + 4);
        new DataView(frame.buffer).setUint32(0, window.grants.at(-1)!.epoch);
        frame.set(data, 4);
        window.transport.send(frame);
      }, command);
    return { dir, page, opened, mac, url, pauseShell, pause, write, stop, input };
  }

  it("delivers a million-byte paste in order to a raw PTY and keeps typing live", async () => {
    const { dir, page, mac, input } = await openTerminal();
    await input(
      "stty raw -echo && touch ready && head -c 1000000 > paste && stty sane && touch complete\r",
    );
    await vi.waitFor(() => expect(existsSync(pathJoin(dir, "ready"))).toBe(true), {
      timeout: 5000,
    });
    await page.evaluate((limit) => {
      const data = Uint8Array.from({ length: 1_000_000 }, (_, i) => 65 + (i % 26));
      for (let i = 0; i < data.length; i += limit) {
        const part = data.subarray(i, i + limit);
        const frame = new Uint8Array(part.length + 4);
        new DataView(frame.buffer).setUint32(0, window.grants[0]!.epoch);
        frame.set(part, 4);
        window.transport.send(frame);
      }
    }, MAX_INPUT_BYTES);
    expect(await page.evaluate(() => window.closedByMac)).toBe(false);
    await vi.waitFor(() => expect(existsSync(pathJoin(dir, "complete"))).toBe(true), {
      timeout: 8000,
    });
    const received = readFileSync(pathJoin(dir, "paste"));
    expect(received.length).toBe(1_000_000);
    expect(received.every((byte, i) => byte === 65 + (i % 26))).toBe(true);
    await input("touch live\r");
    await vi.waitFor(() => expect(existsSync(pathJoin(dir, "live"))).toBe(true), {
      timeout: 5000,
    });
    mac.revoke();
    expect(await mac.done).toBe("type");
  }, 30000);

  const flood = process.env.TERMLATCH_MEASURE_STOPS === "flood";
  if (flood || process.env.TERMLATCH_MEASURE_STOPS === "1") {
    for (const load of flood ? ["flood"] : ["quiet", "heavy"]) {
      for (let trial = 1; trial <= (flood ? 100 : 10); trial++) {
        it(`measures stop delivery ${load} ${trial}`, async () => {
          const { page, mac, pauseShell, pause, stop, input } = await openTerminal(flood);
          if (load !== "quiet") {
            const full = Promise.withResolvers<void>();

            pause.mockImplementation(() => {
              pauseShell();
              if (pause.mock.calls.length === (flood ? 4 : 1)) full.resolve();
            });
            await input("head -c 8388608 /dev/zero\r");
            await full.promise;
          }
          const start = performance.now();
          mac.revoke();
          expect(stop).toHaveBeenCalledOnce();
          const elapsed = stop.mock.results[0]!.value.then(
            () => performance.now() - start,
          );
          expect(await mac.done).toBe("type");
          expect(mac.ending).toBe("revoked");
          const reason = await page.evaluate(() => window.transport.done);
          expect(["stopped", "lost"]).toContain(reason);
          console.info("delivery", name, load, reason, (await elapsed).toFixed(2));
        }, 30000);
      }
    }
  }

  it.each(["type", "view"] as const)(
    "revokes a full real shell window permanently in %s mode",
    async (mode) => {
      const { dir, page, opened, mac, url, pause, write, stop, input } =
        await openTerminal();
      await input("touch accepted; head -c 1048576 /dev/zero\r");
      await page.waitForFunction(() => window.bytes >= 256 * 1024);
      expect(existsSync(pathJoin(dir, "accepted"))).toBe(true);
      expect(pause).toHaveBeenCalledOnce();
      if (mode === "view") {
        mac.viewOnly();
        await page.waitForFunction(() => window.grants.length === 2);
        const grants = await page.evaluate(() => window.grants);
        expect(grants[0]?.mode).toBe("type");
        expect(grants[1]?.mode).toBe("view");
        expect(grants[1]!.epoch).toBeGreaterThan(grants[0]!.epoch);
        await input("touch forbidden\r");
      } else {
        await page.evaluate(() =>
          window.transport.send(
            JSON.stringify({
              t: "resize",
              cols: 100,
              rows: 35,
              epoch: window.grants[0]!.epoch,
            }),
          ),
        );
        await page.waitForFunction(() => window.resized);
      }
      const bytes = await page.evaluate(() => window.bytes);
      mac.revoke();
      expect(stop).toHaveBeenCalledOnce();
      await input("touch revoked\r");
      await page.waitForFunction(() => window.closedByMac);
      expect(await page.evaluate(() => window.bytes)).toBe(bytes);
      expect(write).toHaveBeenCalledOnce();
      expect(await mac.done).toBe("type");
      expect(mac.ending).toBe("revoked");
      expect(["stopped", "lost"]).toContain(
        await page.evaluate(() => window.transport.done),
      );
      expect(await join(page, url)).toBe("failed");
      expect(opened).toHaveBeenCalledOnce();
      expect(existsSync(pathJoin(dir, "forbidden"))).toBe(false);
      expect(existsSync(pathJoin(dir, "revoked"))).toBe(false);
    },
    20000,
  );
});
