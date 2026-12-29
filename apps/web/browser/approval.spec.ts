import { expect, type Page } from "@playwright/test";
import { startRtcTerminal } from "../../agent/src/rtc.ts";
import type { Shell } from "../../agent/src/shell.ts";
import { test as base, shownCode } from "./mac.js";
import { scene } from "./setup.js";

type Reply = string | undefined;
type Step = "code" | "mode";

function owner() {
  const steps: Step[] = [];
  const asked = {
    code: Promise.withResolvers<void>(),
    mode: Promise.withResolvers<void>(),
  };
  const replies = {
    code: Promise.withResolvers<Reply>(),
    mode: Promise.withResolvers<Reply>(),
  };
  return {
    steps,
    asked: (step: Step) => asked[step].promise,
    reply: (step: Step, value: Reply) => replies[step].resolve(value),
    prompt: (step: Step, signal: AbortSignal) => {
      steps.push(step);
      asked[step].resolve();
      signal.addEventListener("abort", () => replies[step].resolve(""), { once: true });
      return replies[step].promise;
    },
  };
}

function standIn() {
  const record = { opened: 0, written: [] as string[], stopped: 0 };
  let emit: (data: Buffer) => void = () => {};
  const open = (): Shell => {
    record.opened += 1;
    return {
      onOutput(receive) {
        emit = receive;
        receive(Buffer.from("standin> "));
      },
      onExit() {},
      write(data) {
        const text = new TextDecoder().decode(data);
        record.written.push(text);
        emit(Buffer.from(text));
      },
      resize() {},
      pause() {},
      resume() {},
      stop() {
        record.stopped += 1;
        return Promise.resolve();
      },
    };
  };
  return { record, open, say: (text: string) => emit(Buffer.from(text)) };
}

type Mac = ReturnType<typeof startMac>;

function startMac(origin: string) {
  const prompt = owner();
  const shell = standIn();
  const link = Promise.withResolvers<string>();
  const agent = startRtcTerminal(origin, link.resolve, prompt.prompt, shell.open);
  return { agent, prompt, shell, link: link.promise };
}

const test = base.extend<{
  mac: () => Promise<Mac & { url: string }>;
  phone: () => Promise<Page>;
  clock: { advance(ms: number): void };
}>({
  mac: async ({ local }, use) => {
    const started: Mac[] = [];
    await use(async () => {
      const mac = startMac(local);
      started.push(mac);
      return { ...mac, url: await mac.link };
    });
    for (const mac of started) {
      mac.agent.revoke();
      await mac.agent.done;
    }
  },
  phone: async ({ browser }, use) => {
    const contexts: Awaited<ReturnType<typeof browser.newContext>>[] = [];
    await use(async () => {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      contexts.push(context);
      return context.newPage();
    });
    await Promise.all(contexts.map((context) => context.close().catch(() => {})));
  },
  clock: async ({}, use) => {
    const real = Date.now;
    let skew = 0;
    Date.now = () => real() + skew;
    await use({
      advance(ms) {
        skew += ms;
      },
    });
    Date.now = real;
  },
});

test.use({ site: "page" });
test.skip(
  ({ browserName }) => browserName === "firefox",
  "Firefox does not reach a WebRTC peer that listens on loopback only",
);

const shows = (page: Page, name: string) =>
  expect(scene(page)).toHaveAttribute("data-scene", name);
const reads = (page: Page, text: string) =>
  expect(page.getByText(text).filter({ visible: true }).first()).toBeVisible();
const screen = (page: Page) => page.locator("#terminal");
async function tap(page: Page) {
  await page.addInitScript(() => {
    const create = RTCPeerConnection.prototype.createDataChannel;
    RTCPeerConnection.prototype.createDataChannel = function (...args) {
      const channel = create.apply(this, args);
      Reflect.set(window, "tapped", channel);
      return channel;
    };
  });
}

function force(page: Page, epoch: number, text: string) {
  return page.evaluate(
    ([number, value]) => {
      const bytes = new TextEncoder().encode(value as string);
      const frame = new Uint8Array(4 + bytes.length);
      new DataView(frame.buffer).setUint32(0, number as number);
      frame.set(bytes, 4);
      (Reflect.get(window, "tapped") as RTCDataChannel).send(frame);
    },
    [epoch, text],
  );
}

async function retry(page: Page, url: string) {
  await page.goto("about:blank");
  await page.goto(url);
}
const quiet = () => new Promise((done) => setTimeout(done, 500));

async function shownNothing(page: Page, ...secrets: string[]) {
  await expect(screen(page)).toBeEmpty();
  await expect(page.locator("#caps b")).toHaveCount(0);
  const text = await page.locator("body").innerText();
  expect(text).not.toContain("standin>");
  for (const secret of secrets) expect(text).not.toContain(secret);
}

async function noShell(mac: Mac) {
  expect(mac.shell.record.opened).toBe(0);
  expect(mac.shell.record.written).toEqual([]);
}

async function burnt(
  mac: Mac & { url: string },
  phone: () => Promise<Page>,
  steps: Step[],
) {
  const again = await phone();
  const other = await phone();
  for (const page of [again, other]) {
    await page.goto(mac.url);
    await shows(page, "failed");
    await shownNothing(page);
  }
  await quiet();
  expect(mac.prompt.steps).toEqual(steps);
  await noShell(mac);
}

test.describe("the same invitation reaches two browsers", () => {
  test("gives the owner's phone no digits when the other browser reserves first", async ({
    mac: start,
    phone,
  }) => {
    const mac = await start();
    const unintended = await phone();
    const intended = await phone();
    await unintended.goto(mac.url);
    const theirs = await shownCode(unintended);
    await mac.prompt.asked("code");

    await intended.goto(mac.url);
    await shows(intended, "busy");
    await reads(intended, "This link is taken.");
    await reads(intended, "Never type digits you cannot see on your own screen.");
    await shownNothing(intended, theirs);
    expect(
      await intended.evaluate(() =>
        JSON.stringify([{ ...localStorage }, { ...sessionStorage }, history.state]),
      ),
    ).toBe("[{},{},null]");

    await retry(intended, mac.url);
    await shows(intended, "busy");
    await shownNothing(intended, theirs);

    await shows(unintended, "code");
    await shownNothing(intended, theirs);
    await unintended.keyboard.type("touch taken");
    await unintended.keyboard.press("Enter");
    await quiet();
    await expect(screen(unintended)).toBeEmpty();
    await noShell(mac);
    expect(mac.prompt.steps).toEqual(["code"]);
  });

  test("ends for both browsers when the owner has nothing to type", async ({
    mac: start,
    phone,
  }) => {
    const mac = await start();
    const unintended = await phone();
    const intended = await phone();
    await unintended.goto(mac.url);
    const theirs = await shownCode(unintended);
    await intended.goto(mac.url);
    await shows(intended, "busy");

    mac.prompt.reply("code", undefined);
    expect(await mac.agent.done).toBeUndefined();
    expect(mac.agent.ending).toBe("stopped");
    await shows(unintended, "failed");
    await shownNothing(unintended, theirs);
    await noShell(mac);

    await retry(intended, mac.url);
    await shows(intended, "failed");
    await shownNothing(intended, theirs);
    await burnt(mac, phone, ["code"]);
  });

  test("lets a guess at the other browser's digits get nowhere", async ({
    mac: start,
    phone,
  }) => {
    const mac = await start();
    const unintended = await phone();
    const intended = await phone();
    await unintended.goto(mac.url);
    const theirs = await shownCode(unintended);
    await intended.goto(mac.url);
    await shows(intended, "busy");

    mac.prompt.reply("code", theirs === "0000" ? "0001" : "0000");
    expect(await mac.agent.done).toBeUndefined();
    expect(mac.agent.ending).toBe("wrong-code");
    await shows(unintended, "failed");
    await shows(intended, "busy");
    await noShell(mac);
    expect(mac.prompt.steps).toEqual(["code"]);
    await burnt(mac, phone, ["code"]);
  });
});

test.describe("a fresh invitation to the intended phone", () => {
  test("shows the four digits to that phone alone, and the digits alone open nothing", async ({
    mac: start,
    phone,
  }) => {
    const mac = await start();
    const intended = await phone();
    const other = await phone();
    await intended.goto(mac.url);
    const code = await shownCode(intended);
    await shows(intended, "code");
    await expect(intended.locator("#caps b")).toHaveText([...code]);
    await mac.prompt.asked("code");

    await other.goto(mac.url);
    await shows(other, "busy");
    await shownNothing(other, code);

    mac.prompt.reply("code", code);
    await shows(intended, "accepted");
    await mac.prompt.asked("mode");
    await reads(intended, "What may this page do?");
    await intended.keyboard.type("touch early");
    await intended.keyboard.press("Enter");
    await quiet();
    await expect(screen(intended)).toBeEmpty();
    await shownNothing(other, code);
    await noShell(mac);
    expect(mac.prompt.steps).toEqual(["code", "mode"]);
  });

  test("gives output and no input after view approval", async ({ mac: start, phone }) => {
    const mac = await start();
    const intended = await phone();
    await tap(intended);
    await intended.goto(mac.url);
    mac.prompt.reply("code", await shownCode(intended));
    await mac.prompt.asked("mode");
    mac.prompt.reply("mode", "view");
    await shows(intended, "looking");
    await expect(screen(intended)).toContainText("standin>");
    expect(mac.shell.record.opened).toBe(1);
    await force(intended, 1, "touch forced");
    await force(intended, 2, "touch stale");

    await intended.keyboard.type("touch viewer");
    await intended.keyboard.press("Enter");
    await intended.locator("#type").click({ force: true });
    await intended.keyboard.type("touch again");
    await intended.keyboard.press("Enter");
    await quiet();
    expect(mac.shell.record.written).toEqual([]);
    await expect(screen(intended)).not.toContainText("touch");
    await shows(intended, "looking");

    mac.shell.say("\r\nmore output");
    await expect(screen(intended)).toContainText("more output");
  });

  test("gives output and input after type approval", async ({ mac: start, phone }) => {
    const mac = await start();
    const intended = await phone();
    await tap(intended);
    await intended.goto(mac.url);
    mac.prompt.reply("code", await shownCode(intended));
    await mac.prompt.asked("mode");
    mac.prompt.reply("mode", "type");
    await shows(intended, "typing");
    await expect(screen(intended)).toContainText("standin>");
    await intended.keyboard.type("touch typed");
    await expect(screen(intended)).toContainText("touch typed");
    await force(intended, 1, " forced");
    await force(intended, 2, " stale");
    await expect(screen(intended)).toContainText("touch typed forced");
    await quiet();
    expect(mac.shell.record.written.join("")).toBe("touch typed forced");
    expect(mac.shell.record.opened).toBe(1);
  });
});

const endings = [
  {
    name: "a wrong code",
    ending: "wrong-code",
    steps: ["code"],
    run: async (mac: Mac, _page: Page, code: string) =>
      mac.prompt.reply("code", code === "0000" ? "0001" : "0000"),
  },
  {
    name: "a refusal",
    ending: "denied",
    steps: ["code", "mode"],
    run: async (mac: Mac, _page: Page, code: string) => {
      mac.prompt.reply("code", code);
      await mac.prompt.asked("mode");
      mac.prompt.reply("mode", "no");
    },
  },
  {
    name: "the phone disconnecting",
    ending: "phone-left",
    steps: ["code", "mode"],
    run: async (mac: Mac, page: Page, code: string) => {
      mac.prompt.reply("code", code);
      await mac.prompt.asked("mode");
      await page.context().close();
      await mac.agent.done;
      mac.prompt.reply("mode", "type");
    },
  },
  {
    name: "the sixty seconds running out",
    ending: "timeout",
    steps: ["code", "mode"],
    run: async (
      mac: Mac,
      _page: Page,
      code: string,
      clock: { advance(ms: number): void },
    ) => {
      mac.prompt.reply("code", code);
      await mac.prompt.asked("mode");
      clock.advance(60_000);
      mac.prompt.reply("mode", "type");
    },
  },
  {
    name: "an approval that arrives after the invitation expired",
    ending: "timeout",
    steps: ["code", "mode"],
    expired: true,
    run: async (
      mac: Mac,
      _page: Page,
      code: string,
      clock: { advance(ms: number): void },
    ) => {
      mac.prompt.reply("code", code);
      await mac.prompt.asked("mode");
      clock.advance(1_000);
      mac.prompt.reply("mode", "type");
    },
  },
] as const;

test.describe("each way an approval can end", () => {
  for (const item of endings) {
    test(`burns the invitation on ${item.name}`, async ({ mac: start, phone, clock }) => {
      const mac = await start();
      if ("expired" in item) clock.advance(299_000);
      const intended = await phone();
      await intended.goto(mac.url);
      const code = await shownCode(intended);
      await mac.prompt.asked("code");
      await item.run(mac, intended, code, clock);
      expect(await mac.agent.done).toBeUndefined();
      expect(mac.agent.ending).toBe(item.ending);
      if (item.ending !== "phone-left") {
        await shows(intended, "failed");
        await reads(intended, "It did not plug in.");
        await reads(intended, "No terminal was opened.");
        await shownNothing(intended);
      }
      await quiet();
      await noShell(mac);
      mac.prompt.reply("mode", "type");
      mac.prompt.reply("code", code);
      await burnt(mac, phone, [...item.steps]);
    });
  }
});

test.describe("revoking from the Mac", () => {
  test("ends a type session at once and the page says so", async ({
    mac: start,
    phone,
  }) => {
    const mac = await start();
    const intended = await phone();
    await intended.goto(mac.url);
    mac.prompt.reply("code", await shownCode(intended));
    await mac.prompt.asked("mode");
    mac.prompt.reply("mode", "type");
    await shows(intended, "typing");
    await intended.keyboard.type("echo one");
    await expect(screen(intended)).toContainText("echo one");

    const before = mac.shell.record.written.join("");
    const started = Date.now();
    mac.agent.revoke();
    await expect(scene(intended)).toHaveAttribute("data-scene", "revoked", {
      timeout: 2_000,
    });
    const took = Date.now() - started;
    expect(took).toBeLessThan(2_000);
    await reads(intended, "Your Mac pulled the plug.");
    await expect(intended.locator("#mood")).toHaveText("Not connected");
    await expect(screen(intended)).toBeEmpty();
    expect(await intended.locator("body").innerText()).not.toContain("echo one");

    await intended.keyboard.type("touch late");
    await intended.keyboard.press("Enter");
    mac.shell.say("late output");
    await quiet();
    await expect(screen(intended)).toBeEmpty();
    expect(mac.shell.record.written.join("")).toBe(before);
    expect(mac.shell.record.stopped).toBe(1);
    await mac.agent.done;
    expect(mac.agent.ending).toBe("revoked");

    const again = await phone();
    await again.goto(mac.url);
    await shows(again, "failed");
    await shownNothing(again);
    expect(mac.shell.record.opened).toBe(1);
  });

  test("ends a view session at once and gives the page nothing more", async ({
    mac: start,
    phone,
  }) => {
    const mac = await start();
    const intended = await phone();
    await intended.goto(mac.url);
    mac.prompt.reply("code", await shownCode(intended));
    await mac.prompt.asked("mode");
    mac.prompt.reply("mode", "view");
    await shows(intended, "looking");
    await expect(screen(intended)).toContainText("standin>");
    mac.agent.revoke();
    await expect(scene(intended)).toHaveAttribute("data-scene", "revoked", {
      timeout: 2_000,
    });
    await reads(intended, "Your Mac pulled the plug.");
    await expect(screen(intended)).toBeEmpty();
    mac.shell.say("late output");
    await quiet();
    await expect(screen(intended)).toBeEmpty();
    expect(mac.shell.record.written).toEqual([]);
    expect(mac.shell.record.stopped).toBe(1);
  });

  test("ends the link before any approval and opens no shell", async ({
    mac: start,
    phone,
  }) => {
    const mac = await start();
    const intended = await phone();
    await intended.goto(mac.url);
    const code = await shownCode(intended);
    await mac.prompt.asked("code");
    mac.agent.revoke();
    await shows(intended, "failed");
    await shownNothing(intended);
    mac.prompt.reply("code", code);
    mac.prompt.reply("mode", "type");
    await mac.agent.done;
    await noShell(mac);
    await burnt(mac, phone, ["code"]);
  });
});

test.describe("slow", () => {
  test.skip(
    !process.env.TERMLATCH_SLOW,
    "Runs a real sixty seconds; set TERMLATCH_SLOW=1",
  );

  test("denies by itself when sixty real seconds pass, and a late answer gets nothing", async ({
    mac: start,
    phone,
  }) => {
    test.setTimeout(150_000);
    const mac = await start();
    const intended = await phone();
    await intended.goto(mac.url);
    mac.prompt.reply("code", await shownCode(intended));
    await mac.prompt.asked("mode");
    const started = Date.now();
    await expect(scene(intended)).toHaveAttribute("data-scene", "failed", {
      timeout: 90_000,
    });
    expect(Date.now() - started).toBeGreaterThanOrEqual(55_000);
    expect(await mac.agent.done).toBeUndefined();
    expect(mac.agent.ending).toBe("timeout");
    mac.prompt.reply("mode", "type");
    await noShell(mac);
    await burnt(mac, phone, ["code", "mode"]);
  });
});
