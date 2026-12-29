import { MAX_INPUT_BYTES } from "@termlatch/protocol";
import { test as base, expect, type Page } from "@playwright/test";
import { FakeAgent, invite } from "./fake-agent.js";

type Fixtures = { agent: FakeAgent; origin: string; problems: string[] };

const test = base.extend<Fixtures>({
  agent: async ({}, use) => {
    const agent = new FakeAgent();
    await use(agent);
    await agent.close();
  },
  origin: async ({ agent }, use) => use(await agent.listen()),
  problems: [
    async ({ page }, use) => {
      const problems: string[] = [];
      page.on("console", (message) => {
        if (message.type() === "error") problems.push(message.text());
      });
      page.on("pageerror", (error) => problems.push(error.message));
      await page.addInitScript(() => {
        addEventListener("securitypolicyviolation", (event) => {
          console.error(`CSP ${event.violatedDirective} ${event.blockedURI}`);
        });
      });
      await use(problems);
      expect(problems).toEqual([]);
    },
    { auto: true },
  ],
});

const rows = (page: Page) => page.locator(".xterm-rows");
const title = (page: Page) => page.locator("#title");

async function join(page: Page, agent: FakeAgent, origin: string): Promise<void> {
  await page.goto(`${origin}#${invite}`);
  await expect(title(page)).toHaveText("Waiting for approval");
  await expect.poll(() => agent.of("hello").length).toBe(1);
}

test("takes the invitation out of the address before connecting", async ({
  page,
  agent,
  origin,
}) => {
  await page.addInitScript(() => {
    const order: string[] = [];
    Object.assign(window, { order });
    const replace = history.replaceState.bind(history);
    history.replaceState = (...args) => {
      order.push("replace");
      replace(...args);
    };
    window.WebSocket = class extends WebSocket {
      constructor(url: string | URL) {
        super(url);
        order.push(`socket ${location.href}`);
      }
    };
  });
  await join(page, agent, origin);

  expect(page.url()).toBe(origin);
  expect(
    await page.evaluate(() => (window as unknown as { order: string[] }).order),
  ).toEqual(["replace", `socket ${origin}`]);
  expect(agent.of("hello")).toEqual([{ t: "hello", v: 1, method: "loopback", invite }]);
  expect(
    await page.evaluate(() => [
      { ...localStorage },
      { ...sessionStorage },
      document.cookie,
      history.state,
    ]),
  ).toEqual([{}, {}, "", null]);
  expect(await page.content()).not.toContain(invite);
  expect(agent.requests.join()).not.toContain(invite);
});

test("asks for the full link after a reload or without one", async ({
  page,
  agent,
  origin,
}) => {
  await join(page, agent, origin);
  await page.reload();
  await expect(title(page)).toHaveText("No link");
  await page.goto(`${origin}#short`);
  await expect(title(page)).toHaveText("No link");
  expect(page.url()).toBe(origin);
  expect(agent.of("hello")).toHaveLength(1);
});

test("starts again when a new link is opened in the same tab", async ({
  page,
  agent,
  origin,
}) => {
  await join(page, agent, origin);
  agent.send({ t: "denied" });
  await expect(title(page)).toHaveText("Not allowed");
  await page.evaluate((value) => (location.hash = value), invite);
  await expect(title(page)).toHaveText("Waiting for approval");
  expect(page.url()).toBe(origin);
  expect(agent.of("hello")).toHaveLength(2);
});

test("requests only its own files", async ({ page, agent, origin }) => {
  const outside: string[] = [];
  page.on("request", (request) => {
    if (!request.url().startsWith(origin)) outside.push(request.url());
  });
  await join(page, agent, origin);
  agent.grant("type");
  agent.output("hello");
  await expect(rows(page)).toContainText("hello");
  expect(outside).toEqual([]);
  expect(await page.locator("script:not([src])").count()).toBe(0);
});

test("types text, Unicode and Ctrl+C", async ({ page, agent, origin }) => {
  await join(page, agent, origin);
  agent.grant("type", 5);
  await expect(page.locator("#detail")).toHaveText("You can type.");
  await page.keyboard.type("echo hi");
  await page.keyboard.press("Enter");
  await page.keyboard.insertText("é 漢字 👋");
  await page.keyboard.press("Control+c");
  await expect.poll(() => agent.input).toBe("echo hi\ré 漢字 👋\u0003");
  expect(new Set(agent.inputFrames.map((frame) => frame.epoch))).toEqual(new Set([5]));
  expect(agent.invalid).toEqual([]);
});

test("sends a large paste whole, in order and bracketed", async ({
  page,
  agent,
  origin,
}) => {
  await join(page, agent, origin);
  agent.grant("type");
  agent.output("\u001b[?2004hready");
  await expect(rows(page)).toContainText("ready");
  const text = Array.from({ length: 6000 }, (_, i) => `${i} é漢`).join(" ");
  await page.evaluate((value) => {
    const data = new DataTransfer();
    data.setData("text/plain", value);
    const event = new ClipboardEvent("paste", { clipboardData: data, bubbles: true });
    if (!event.clipboardData?.getData("text/plain")) {
      Object.defineProperty(event, "clipboardData", { value: data });
    }
    document.querySelector(".xterm-helper-textarea")!.dispatchEvent(event);
  }, text);
  await expect.poll(() => agent.input).toBe(`\u001b[200~${text}\u001b[201~`);
  expect(agent.inputFrames.length).toBeGreaterThan(2);
  expect(
    agent.inputFrames.slice(0, -1).every((f) => f.data.length === MAX_INPUT_BYTES),
  ).toBe(true);
});

test("owns the size in type mode and applies it when told", async ({
  page,
  agent,
  origin,
}) => {
  await join(page, agent, origin);
  agent.grant("type");
  await expect.poll(() => agent.of("resize").length).toBe(1);
  const first = agent.of("resize")[0]!;
  await expect(rows(page).locator("> div")).toHaveCount(24);
  agent.send({ t: "size", cols: first.cols, rows: first.rows });
  await expect(rows(page).locator("> div")).toHaveCount(first.rows);
  await expect.poll(() => agent.of("ack").at(-1)?.seq).toBe(1);

  await page.setViewportSize({ width: 390, height: 700 });
  await expect.poll(() => agent.of("resize").at(-1)!.cols).toBeLessThan(60);
  const second = agent.of("resize").at(-1)!;
  agent.send({ t: "size", cols: second.cols, rows: second.rows });
  await expect(rows(page).locator("> div")).toHaveCount(second.rows);
  await page.waitForTimeout(300);
  expect(agent.of("resize").at(-1)).toEqual(second);
});

test("answers terminal queries in type mode only", async ({ page, agent, origin }) => {
  await join(page, agent, origin);
  agent.grant("type");
  agent.output("\u001b[6n");
  await expect.poll(() => agent.input).toBe("\u001b[1;1R");

  agent.grant("view", 2, 1);
  await expect(title(page)).toHaveText("Connected, view only");
  agent.output("\u001b[6n\u001b[c\u001b]10;?\u0007\u001b[?1004h\u001b[?1000hquiet");
  await expect(rows(page)).toContainText("quiet");
  const resizes = agent.of("resize").length;
  await page.locator(".xterm-screen").click({ position: { x: 40, y: 40 } });
  await page.keyboard.type("rm");
  await page.keyboard.press("Control+c");
  await page.setViewportSize({ width: 600, height: 500 });
  await page.waitForTimeout(300);
  expect(agent.input).toBe("\u001b[1;1R");
  expect(agent.of("resize")).toHaveLength(resizes);
  expect(agent.of("ack").at(-1)).toEqual({ t: "ack", epoch: 2, seq: 2 });
});

test("shows and acks a lot of output in order", async ({ page, agent, origin }) => {
  await join(page, agent, origin);
  agent.grant("view", 1, 10);
  const frame = "0123456789abcde\r\n".repeat(900);
  for (let i = 0; i < 300; i += 1) agent.output(frame);
  agent.output("the end");
  await expect.poll(() => agent.of("ack").at(-1)?.seq, { timeout: 10_000 }).toBe(311);
  await expect(rows(page)).toContainText("the end");
  const seqs = agent.of("ack").map((ack) => ack.seq);
  expect(seqs).toEqual([...new Set(seqs)].sort((a, b) => a - b));
});

test("keeps characters split across frames", async ({ page, agent, origin }) => {
  await join(page, agent, origin);
  agent.grant("view");
  const text = Buffer.from("漢é👋");
  for (const byte of text) agent.output(Uint8Array.of(byte));
  await expect(rows(page)).toContainText("漢é👋");
});

test("gives wide characters two cells", async ({ page, agent, origin }) => {
  await join(page, agent, origin);
  agent.grant("type");
  agent.output("é漢👋\u001b[6n");
  await expect.poll(() => agent.input).toBe("\u001b[1;6R");
});

test("a wide view scrolls inside the page on a phone", async ({
  page,
  agent,
  origin,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await join(page, agent, origin);
  agent.grant("view", 1, 0, 120, 60);
  agent.output("wide");
  await expect(rows(page)).toContainText("wide");
  const widths = await page.evaluate(() => {
    const main = document.querySelector("main")!;
    main.scrollLeft = 10000;
    return [
      document.documentElement.scrollWidth,
      main.clientWidth,
      main.scrollWidth,
      main.scrollLeft,
    ];
  });
  expect(widths[0]).toBe(390);
  expect(widths[2]).toBeGreaterThan(900);
  expect(widths[3]).toBe(widths[2]! - widths[1]!);
});

test("keeps the last screen when the shell ends", async ({ page, agent, origin }) => {
  await join(page, agent, origin);
  agent.grant("type");
  agent.output("last words");
  agent.send({ t: "exit", code: 2 });
  await expect(title(page)).toHaveText("Ended");
  await expect(page.locator("#detail")).toContainText("exited with code 2");
  agent.socket!.close();
  await page.keyboard.type("x");
  await expect(rows(page)).toContainText("last words");
  await expect(title(page)).toHaveText("Ended");
  expect(agent.input).toBe("");
});

test("says when the connection is lost", async ({ page, agent, origin, problems }) => {
  await join(page, agent, origin);
  agent.grant("type");
  agent.output("still here");
  await expect(rows(page)).toContainText("still here");
  agent.socket!.terminate();
  await expect(title(page)).toHaveText("Connection lost");
  await expect(page.locator("#detail")).toContainText("no longer live");
  await expect(rows(page)).toContainText("still here");
  const dropped =
    /^WebSocket connection to .* failed: The network connection was lost\.$/;
  problems.splice(0, problems.length, ...problems.filter((text) => !dropped.test(text)));
});

test("explains a refused link", async ({ page, agent, origin }) => {
  await join(page, agent, origin);
  agent.socket!.close();
  await expect(page.locator("#detail")).toContainText("already used or has expired");
});
