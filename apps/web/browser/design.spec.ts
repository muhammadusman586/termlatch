import { expect, type Page } from "@playwright/test";
import type { FakeAgent } from "./fake-agent.js";
import { invite } from "./fake-agent.js";
import { join, rows, scene, status, test } from "./setup.js";

const textarea = (page: Page) => page.locator(".xterm-helper-textarea");
const note = (page: Page) => page.locator("#note");

async function type(page: Page, agent: FakeAgent, origin: string): Promise<void> {
  await join(page, agent, origin);
  agent.grant("type");
  await expect(scene(page)).toHaveAttribute("data-scene", "typing");
  await expect(textarea(page)).toBeFocused();
  await expect.poll(() => agent.of("resize").length).toBe(1);
  const { cols, rows } = agent.of("resize")[0]!;
  agent.send({ t: "size", cols, rows });
}

async function drag(page: Page, to: { x: number; y: number }): Promise<void> {
  const plug = (await page.locator("#grab").boundingBox())!;
  await page.mouse.move(plug.x + plug.width / 2, plug.y + plug.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
}

async function port(page: Page, name: string): Promise<{ x: number; y: number }> {
  const box = (await page.locator(`#port-${name}`).boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

const settled = (page: Page, name: string) =>
  expect
    .poll(async () => {
      const plug = (await page.locator("#grab").boundingBox())!;
      return Math.abs(plug.x + plug.width / 2 - (await port(page, name)).x);
    })
    .toBeLessThan(1);

test.describe("states", () => {
  const states: [string, string, string, (agent: FakeAgent) => void][] = [
    ["waiting", "Almost plugged in.", "counts as no", () => {}],
    [
      "denied",
      "Your Mac said no.",
      "No shell was opened",
      (a) => a.send({ t: "denied" }),
    ],
    ["refused", "This link no longer works.", "used already", (a) => a.socket!.close()],
    ["looking", "Looking only", "Your Mac allowed looking", (a) => a.grant("view")],
    ["typing", "Typing", "goes to your Mac", (a) => a.grant("type")],
    [
      "ended",
      "The shell ended.",
      "stopped by signal 9",
      (a) => {
        a.grant("type");
        a.send({ t: "exit", code: null, signal: 9 });
      },
    ],
    [
      "lost",
      "Disconnected to be safe.",
      "did not understand",
      (a) => {
        a.grant("type");
        a.socket!.send("{}");
      },
    ],
  ];
  for (const width of [1280, 390]) {
    for (const [name, title, text, act] of states) {
      test(`${name} at ${width}`, async ({ page, agent, origin }) => {
        await page.setViewportSize({ width, height: 800 });
        await join(page, agent, origin);
        act(agent);
        await expect(scene(page)).toHaveAttribute("data-scene", name);
        await expect(status(page)).toContainText(title.replace(/\.$/, ""));
        await expect(status(page)).toContainText(text);
        await expect(page).toHaveTitle(new RegExp(title.replace(".", "\\.")));
        await expect(
          page.getByText(title, { exact: true }).filter({ visible: true }).first(),
        ).toBeVisible();
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(width);
      });
    }
  }
});

test("shows connecting only when it takes a while", async ({ page, origin }) => {
  await page.addInitScript(() => {
    window.WebSocket = class extends EventTarget {
      close() {}
    } as unknown as typeof WebSocket;
  });
  await page.clock.install({ time: 0 });
  await page.clock.pauseAt(1_000);
  await page.goto(`${origin}#${invite}`);
  await expect(page.locator("#wait")).toBeHidden();
  await page.clock.runFor(299);
  await expect(page.locator("#wait")).toBeHidden();
  await page.clock.runFor(1);
  await expect(page.locator("#wait")).toBeVisible();
  await expect(page.locator("#headline")).toHaveText("Reaching your Mac.");
  await expect(page.locator("#card")).toBeHidden();
});

test("uses only the bundled fonts", async ({ page, agent, origin }) => {
  await type(page, agent, origin);
  await expect
    .poll(() => agent.requests.filter((url) => url.endsWith(".woff2")).sort())
    .toEqual([
      "/fonts/rounded-700.woff2",
      "/fonts/rounded-800.woff2",
      "/fonts/termlatch-mono.woff2",
    ]);
  await expect
    .poll(() =>
      page.evaluate(() => document.fonts.check('14.5px "Termlatch Mono"', "a│")),
    )
    .toBe(true);
});

test("disconnects after one question", async ({ page, agent, origin }) => {
  await type(page, agent, origin);
  await page.locator("#ask").click();
  await expect(page.locator("#mood")).toHaveText("This stops the shell");
  await expect(page.locator("#leave")).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(textarea(page)).toBeFocused();
  await expect(page.locator("#mood")).toHaveText("Typing");
  await page.locator("#ask").click();
  await page.locator("#stay").click();
  await expect(textarea(page)).toBeFocused();
  expect(agent.input).toBe("");
  await page.keyboard.press("Escape");
  await expect.poll(() => agent.input).toBe("\u001b");

  const closed = new Promise((resolve) => agent.socket!.once("close", resolve));
  await page.locator("#ask").click();
  await page.keyboard.press("Enter");
  await closed;
  await expect(scene(page)).toHaveAttribute("data-scene", "left");
  await expect(status(page)).toContainText(
    "You unplugged. That stopped the command too.",
  );
  await expect(page.locator("#look")).toBeDisabled();
  await expect(page.locator("#type")).toBeDisabled();
  await expect(page.locator("#ask")).toBeHidden();
});

test("asks in a strip that keeps Look and Type on a phone", async ({
  page,
  agent,
  origin,
}) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await type(page, agent, origin);
  const size = await page.locator("#terminal").boundingBox();
  await page.locator("#ask").click();
  const strip = page.locator("#asked");
  await expect(strip.getByText("This stops the shell on your Mac.")).toBeVisible();
  await expect(page.locator("#mood")).toHaveText("Typing");
  await expect(page.locator("#look")).toBeVisible();
  await expect(page.locator("#type")).toBeVisible();
  await expect(page.locator("#leave")).toBeFocused();
  const box = (await strip.boundingBox())!;
  const lip = (await page.locator(".lip").boundingBox())!;
  expect([box.x, box.width]).toEqual([0, 390]);
  expect(box.y).toBe(lip.y + lip.height);
  for (const name of ["#leave", "#stay"]) {
    expect((await page.locator(name).boundingBox())!.height).toBe(48);
  }
  expect(await page.locator("#terminal").boundingBox()).toEqual(size);
  await page.keyboard.press("Escape");
  await expect(strip).toBeHidden();
  await expect(textarea(page)).toBeFocused();
});

test("looking by choice sends nothing typed", async ({ page, agent, origin }) => {
  await type(page, agent, origin);
  await page.locator("#look").click();
  await expect(scene(page)).toHaveAttribute("data-scene", "holding");
  await page.keyboard.type("ab");
  await page.keyboard.press("Control+c");
  await page.keyboard.press("ArrowUp");
  await expect(note(page)).toHaveText("Nothing was sent. Plug into Type first.");

  await page.evaluate(() => {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    document.querySelector(".xterm-screen")!.dispatchEvent(event);
  });
  const screen = page.locator(".xterm-screen");
  const at = { position: { x: 200, y: 200 } };
  await screen.click(at);
  await screen.click({ ...at, modifiers: ["Alt"] });
  await page.keyboard.type("cd");
  agent.output("\u001b[?1049hfull screen");
  await expect(rows(page)).toContainText("full screen");
  await page.mouse.wheel(0, 300);
  agent.output("\u001b[?1003h\u001b[?1006h mouse");
  await expect(rows(page)).toContainText("mouse");
  await screen.click(at);
  await page.mouse.move(300, 300);
  await page.mouse.wheel(0, 300);
  await page.waitForTimeout(200);
  expect(agent.input).toBe("");

  agent.output("\u001b[?1003l\u001b[H\u001b[6n");
  await expect.poll(() => agent.input).toBe("\u001b[1;1R");
  const before = agent.of("resize").length;
  await page.setViewportSize({ width: 1000, height: 600 });
  await expect.poll(() => agent.of("resize").length).toBeGreaterThan(before);

  await page.locator("#type").click();
  await expect(textarea(page)).toBeFocused();
  await page.keyboard.type("x");
  await expect.poll(() => agent.input).toBe("\u001b[1;1Rx");
  await page.mouse.move(300, 300);
  await page.mouse.wheel(0, 300);
  await expect.poll(() => agent.input.length).toBeGreaterThan(7);
});

test("explains a refused key when the Mac allowed looking only", async ({
  page,
  agent,
  origin,
}) => {
  await join(page, agent, origin);
  agent.grant("view");
  await expect(scene(page)).toHaveAttribute("data-scene", "looking");
  const height = (await page.locator("#terminal").boundingBox())!.height;
  await page.locator("#type").click({ force: true });
  await expect(note(page)).toContainText("Your Mac allowed looking only");
  expect((await page.locator("#terminal").boundingBox())!.height).toBe(height);
  await expect(note(page)).toBeHidden({ timeout: 6000 });
  await page.keyboard.type("x");
  await expect(note(page)).toBeVisible();
  await expect(page.locator("#type")).toHaveAttribute("aria-disabled", "true");
  expect(agent.input).toBe("");
});

test("Ctrl+Shift+L leaves the terminal", async ({ page, agent, origin }) => {
  await type(page, agent, origin);
  await expect(textarea(page)).toHaveAttribute("aria-description", /Control Shift L/);
  await page.keyboard.press("Tab");
  await expect.poll(() => agent.input).toBe("\t");
  await page.keyboard.press("Control+Shift+L");
  await expect(page.locator("#look")).toBeFocused();
  expect(agent.input).toBe("\t");
});

for (const width of [1280, 390]) {
  test(`the plug can be dragged at ${width}`, async ({ page, agent, origin }) => {
    await page.setViewportSize({ width, height: 800 });
    await type(page, agent, origin);
    await settled(page, "type");
    await drag(page, await port(page, "look"));
    await expect(scene(page)).toHaveAttribute("data-scene", "holding");
    await settled(page, "look");
    await drag(page, await port(page, "type"));
    await expect(scene(page)).toHaveAttribute("data-scene", "typing");
    await settled(page, "type");
    await drag(page, { x: 60, y: 400 });
    await expect(page.locator("#leave")).toBeFocused();
    await page.locator("#stay").click();
    await settled(page, "type");
    await expect(scene(page)).toHaveAttribute("data-scene", "typing");
  });
}

test("a shut Type port sends the plug back", async ({ page, agent, origin }) => {
  await join(page, agent, origin);
  agent.grant("view");
  await settled(page, "look");
  await drag(page, await port(page, "type"));
  await expect(note(page)).toContainText("Your Mac allowed looking only");
  await expect(scene(page)).toHaveAttribute("data-scene", "looking");
  await settled(page, "look");
});

test("keeps the size and the last lines when the shell ends", async ({
  page,
  agent,
  origin,
}) => {
  await type(page, agent, origin);
  agent.output(Array.from({ length: 200 }, (_, i) => `line ${i}`).join("\r\n"));
  await expect(rows(page)).toContainText("line 199");
  const resizes = agent.of("resize").length;
  agent.send({ t: "exit", code: 0 });
  await expect(page.locator("#panel")).toBeVisible();
  const last = page.locator(".xterm-rows > div").last();
  await expect(last).toContainText("line 199");
  const line = (await last.boundingBox())!;
  const panel = (await page.locator("#panel").boundingBox())!;
  expect(line.y + line.height).toBeLessThanOrEqual(panel.y);
  await page.waitForTimeout(300);
  expect(agent.of("resize")).toHaveLength(resizes);
});

test("follows the system theme while open", async ({ page, agent, origin }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await type(page, agent, origin);
  const colours = () =>
    page.evaluate(() =>
      [".deck", ".xterm-scrollable-element"].map(
        (selector) => getComputedStyle(document.querySelector(selector)!).backgroundColor,
      ),
    );
  await expect.poll(colours).toEqual(["rgb(32, 18, 58)", "rgb(32, 18, 58)"]);
  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(colours).toEqual(["rgb(22, 11, 42)", "rgb(22, 11, 42)"]);
});

test.describe("motion", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const counts = { frames: 0, draws: 0 };
      Object.assign(window, { counts });
      const request = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (callback) => {
        counts.frames += 1;
        return request(callback);
      };
      const clear = CanvasRenderingContext2D.prototype.clearRect;
      CanvasRenderingContext2D.prototype.clearRect = function (...args) {
        if (this.canvas.id === "cord") counts.draws += 1;
        clear.apply(this, args);
      };
    });
  });
  const counts = (page: Page) =>
    page.evaluate(() => ({
      ...(window as unknown as { counts: { frames: number; draws: number } }).counts,
    }));

  test("stops when idle", async ({ page, agent, origin }) => {
    await join(page, agent, origin);
    await expect.poll(async () => (await counts(page)).draws).toBeGreaterThan(10);
    let last = { frames: -1, draws: -1 };
    await expect
      .poll(
        async () => {
          const next = await counts(page);
          const same = next.frames === last.frames;
          last = next;
          return same;
        },
        { intervals: [500], timeout: 30_000 },
      )
      .toBe(true);
    await page.waitForTimeout(500);
    expect(await counts(page)).toEqual(last);
  });

  test("reduced motion draws the settled cord without animating", async ({
    page,
    agent,
    origin,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await join(page, agent, origin);
    await page.waitForTimeout(500);
    const { draws } = await counts(page);
    expect(draws).toBeGreaterThan(0);
    expect(draws).toBeLessThan(6);
    await page.waitForTimeout(300);
    expect((await counts(page)).draws).toBe(draws);

    agent.grant("type");
    await expect(scene(page)).toHaveAttribute("data-scene", "typing");
    await settled(page, "type");
    await drag(page, await port(page, "look"));
    await expect(scene(page)).toHaveAttribute("data-scene", "holding");
    await settled(page, "look");
    await page.keyboard.type("x");
    await expect(note(page)).toBeVisible();
    expect(
      await page
        .locator("#mood")
        .evaluate((node) => getComputedStyle(node).animationName),
    ).toBe("none");
  });
});
