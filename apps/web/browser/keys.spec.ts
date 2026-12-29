import { expect, type Page } from "@playwright/test";
import type { FakeAgent } from "./fake-agent.js";
import { test as real } from "./local.js";
import { join, paste, rows, scene, test } from "./setup.js";

const textarea = (page: Page) => page.locator(".xterm-helper-textarea");
const row = (page: Page) => page.getByRole("group", { name: "Terminal keys" });
const key = (page: Page, name: string) =>
  row(page).getByRole("button", { name, exact: true });
const names = ["Escape", "Tab", "Control", "Left", "Down", "Up", "Right"];

async function type(page: Page, agent: FakeAgent, origin: string): Promise<void> {
  await join(page, agent, origin);
  agent.grant("type");
  await expect(scene(page)).toHaveAttribute("data-scene", "typing");
  await expect(textarea(page)).toBeFocused();
  await expect.poll(() => agent.of("resize").length).toBeGreaterThan(0);
}

async function show(page: Page, agent: FakeAgent, output: string): Promise<void> {
  agent.output(`${output}shown`);
  await expect(rows(page)).toContainText("shown");
}

async function hold(page: Page, name: string): Promise<void> {
  const box = (await key(page, name).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
}

async function quiet(page: Page, agent: FakeAgent): Promise<void> {
  await page.waitForTimeout(100);
  const { length } = agent.inputFrames;
  await page.waitForTimeout(700);
  expect(agent.inputFrames).toHaveLength(length);
}

const input = (page: Page, text: string, composing: boolean) =>
  page.evaluate(
    ([data, composing]) => {
      const area = document.querySelector<HTMLTextAreaElement>(".xterm-helper-textarea")!;
      const inputType = composing ? "insertCompositionText" : "insertText";
      const more = { bubbles: true, composed: true };
      area.dispatchEvent(
        new KeyboardEvent("keydown", { ...more, key: "Unidentified", keyCode: 229 }),
      );
      if (composing) area.dispatchEvent(new CompositionEvent("compositionstart", more));
      const before = new InputEvent("beforeinput", {
        ...more,
        inputType,
        data,
        cancelable: !composing,
      });
      if (!area.dispatchEvent(before)) return;
      if (composing) {
        area.dispatchEvent(new CompositionEvent("compositionupdate", { ...more, data }));
      }
      area.value += data;
      area.dispatchEvent(new InputEvent("input", { ...more, inputType, data }));
    },
    [text, composing] as const,
  );

test("sends every key and keeps the keyboard open", async ({ page, agent, origin }) => {
  await type(page, agent, origin);
  await page.evaluate(() => {
    const area = document.querySelector(".xterm-helper-textarea")!;
    area.addEventListener("blur", () => document.body.setAttribute("data-blurred", ""));
  });
  for (const name of names) if (name !== "Control") await key(page, name).tap();
  await key(page, "Control").tap();
  await key(page, "Control R").click();
  expect(agent.invalid).toEqual([]);
  await expect
    .poll(() => agent.input)
    .toBe("\u001b\t\u001b[D\u001b[B\u001b[A\u001b[C\u0012");
  expect(agent.inputFrames.every(({ epoch }) => epoch === 1)).toBe(true);
  await expect(textarea(page)).toBeFocused();
  await expect(page.locator("body")).not.toHaveAttribute("data-blurred");
  await page.keyboard.type("ls");
  await expect.poll(() => agent.input).toMatch(/ls$/);
});

test("arrows follow the application cursor mode", async ({ page, agent, origin }) => {
  await type(page, agent, origin);
  await show(page, agent, "\u001b[?1h");
  await key(page, "Up").tap();
  await key(page, "Control").tap();
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => agent.input).toBe("\u001bOA\u001b[1;5D");
  await show(page, agent, "\u001b[?1l\u001b[2J");
  await key(page, "Up").tap();
  await expect.poll(() => agent.input).toBe("\u001bOA\u001b[1;5D\u001b[A");
});

test("Ctrl works for one key and can be cancelled", async ({ page, agent, origin }) => {
  await type(page, agent, origin);
  const control = key(page, "Control");
  await expect(control).toHaveAttribute("aria-pressed", "false");
  for (const letter of ["c", "d", "z", "l", "["]) {
    await control.tap();
    await expect(control).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press(letter);
    await expect(control).toHaveAttribute("aria-pressed", "false");
  }
  await page.keyboard.type("c");
  await expect.poll(() => agent.input).toBe("\u0003\u0004\u001a\f\u001bc");
  await control.tap();
  await control.tap();
  await expect(control).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.type("d");
  await expect.poll(() => agent.input).toBe("\u0003\u0004\u001a\f\u001bcd");
});

test("Ctrl turns the arrows into C, Z, R and L once", async ({ page, agent, origin }) => {
  await type(page, agent, origin);
  const status = page.getByRole("status");
  for (const letter of ["C", "Z", "R", "L"]) {
    await key(page, "Control").tap();
    await expect(status).toHaveText("Control is on for the next key.");
    await expect(key(page, `Control ${letter}`).getByText(letter)).toBeVisible();
    await hold(page, `Control ${letter}`);
    await page.waitForTimeout(600);
    await page.mouse.up();
    await expect(status).toHaveText("Control is off.");
  }
  expect(agent.input).toBe("\u0003\u001a\u0012\f");
  await expect(key(page, "Left")).toBeVisible();
  for (const name of ["Escape", "Tab"]) {
    await key(page, "Control").tap();
    await key(page, name).tap();
    await expect(key(page, "Control")).toHaveAttribute("aria-pressed", "false");
  }
  await expect.poll(() => agent.input).toBe("\u0003\u001a\u0012\f\u001b\t");
});

test("Ctrl does not touch answers from the terminal or a paste", async ({
  page,
  agent,
  origin,
}) => {
  await type(page, agent, origin);
  await key(page, "Control").tap();
  agent.output("\u001b[H\u001b[6n");
  await expect.poll(() => agent.input).toBe("\u001b[1;1R");
  await expect(key(page, "Control")).toHaveAttribute("aria-pressed", "true");
  await paste(page, "c");
  await expect.poll(() => agent.input).toBe("\u001b[1;1Rc");
  await expect(key(page, "Control")).toHaveAttribute("aria-pressed", "false");
});

for (const composing of [false, true]) {
  test(`Ctrl reads a keyboard that only reports ${composing ? "compositions" : "input"}`, async ({
    page,
    agent,
    origin,
  }) => {
    await type(page, agent, origin);
    await key(page, "Control").tap();
    await input(page, "c", composing);
    await expect.poll(() => agent.input).toBe("\u0003");
    await expect(textarea(page)).toHaveValue("");
    await page.waitForTimeout(100);
    await input(page, "ls", false);
    await expect.poll(() => agent.input).toBe("\u0003ls");
  });
}

test("sends a half-typed word once, before the key", async ({ page, agent, origin }) => {
  await type(page, agent, origin);
  await input(page, "Doc", true);
  await page.waitForTimeout(100);
  expect(agent.input).toBe("");
  await key(page, "Tab").tap();
  await expect.poll(() => agent.input).toBe("Doc\t");
  await page.waitForTimeout(100);
  await input(page, "x", false);
  await expect.poll(() => agent.input).toBe("Doc\tx");
});

test("a real composition in Chromium keeps its order", async ({
  page,
  agent,
  origin,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "Only Chromium can start one from a test");
  await type(page, agent, origin);
  const chrome = await page.context().newCDPSession(page);
  const compose = (text: string) =>
    chrome.send("Input.imeSetComposition", {
      text,
      selectionStart: text.length,
      selectionEnd: text.length,
    });
  await compose("D");
  await compose("Doc");
  await key(page, "Tab").tap();
  await expect.poll(() => agent.input).toBe("Doc\t");
  await compose("l");
  await compose("ls");
  await key(page, "Control").tap();
  await expect.poll(() => agent.input).toBe("Doc\tls");
  await compose("c");
  await expect.poll(() => agent.input).toBe("Doc\tls\u0003");
  await compose("p");
  await compose("pw");
  await chrome.send("Input.insertText", { text: "pwd" });
  await expect.poll(() => agent.input).toBe("Doc\tls\u0003pwd");
  await expect(textarea(page)).toBeFocused();
});

test("holding an arrow repeats until it is let go", async ({ page, agent, origin }) => {
  await type(page, agent, origin);
  await hold(page, "Up");
  await expect.poll(() => agent.inputFrames.length).toBeGreaterThan(4);
  await page.mouse.up();
  await quiet(page, agent);
  expect(agent.input).toMatch(/^(\u001b\[A)+$/);
  await expect(textarea(page)).toBeFocused();
});

test("quick presses in a row never count twice", async ({ page, agent, origin }) => {
  await type(page, agent, origin);
  await page.evaluate(async () => {
    const fire = (name: string, type: string) =>
      document
        .querySelector(`[data-key="${name}"]`)!
        .dispatchEvent(new PointerEvent(type, { bubbles: true }));
    const pause = () => new Promise((resolve) => setTimeout(resolve, 50));
    fire("Control", "pointerdown");
    fire("Control", "pointerup");
    fire("ArrowRight", "pointerdown");
    await pause();
    fire("ArrowRight", "pointerup");
    fire("ArrowRight", "click");
    await pause();
    fire("Control", "pointerdown");
    fire("Control", "pointerup");
    await pause();
    fire("Control", "click");
  });
  await expect(key(page, "Control")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => agent.input).toBe("\f");
});

test("holding Esc or Tab sends it once", async ({ page, agent, origin }) => {
  await type(page, agent, origin);
  for (const name of ["Escape", "Tab"]) {
    await hold(page, name);
    await page.waitForTimeout(700);
    await page.mouse.up();
  }
  expect(agent.input).toBe("\u001b\t");
});

test.describe("a held arrow stops", () => {
  const stops: [string, (page: Page, agent: FakeAgent) => unknown][] = [
    [
      "when the touch is cancelled",
      (page) =>
        page.evaluate(() => {
          for (let pointerId = 0; pointerId < 5; pointerId += 1) {
            dispatchEvent(new PointerEvent("pointercancel", { pointerId }));
          }
        }),
    ],
    [
      "when the window loses focus",
      (page) => page.evaluate(() => dispatchEvent(new Event("blur"))),
    ],
    [
      "when the page is hidden",
      (page) =>
        page.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))),
    ],
    ["when the keyboard closes", (page) => textarea(page).blur()],
    ["when Look is chosen", (page) => page.locator("#look").dispatchEvent("click")],
    ["when the question opens", (page) => page.locator("#ask").dispatchEvent("click")],
    ["when the Mac allows looking only", (_, agent) => regrant(agent)],
    ["when the shell ends", (_, agent) => agent.send({ t: "exit", code: 0 })],
  ];
  const regrant = (agent: FakeAgent) => agent.grant("view", 2, sizes(agent));
  const sizes = (agent: FakeAgent) =>
    Math.max(0, ...agent.of("ack").map((message) => message.seq));
  for (const [name, stop] of stops) {
    test(name, async ({ page, agent, origin }) => {
      await type(page, agent, origin);
      await hold(page, "Down");
      await expect.poll(() => agent.inputFrames.length).toBeGreaterThan(2);
      await stop(page, agent);
      await quiet(page, agent);
      expect(agent.invalid).toEqual([]);
    });
  }
});

test("sends nothing without permission", async ({ page, agent, origin }) => {
  await join(page, agent, origin);
  const press = () =>
    page.evaluate(() => {
      for (const button of document.querySelectorAll<HTMLElement>("#keys button")) {
        button.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
        button.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
        button.click();
      }
    });
  await expect(row(page)).toBeHidden();
  await press();
  agent.grant("view");
  await expect(scene(page)).toHaveAttribute("data-scene", "looking");
  await expect(row(page)).toBeHidden();
  await press();
  agent.grant("type", 2);
  await expect(row(page)).toBeVisible();
  await key(page, "Control").tap();
  await page.locator("#look").tap();
  await expect(scene(page)).toHaveAttribute("data-scene", "holding");
  await expect(row(page)).toBeHidden();
  await press();
  await page.locator("#type").tap();
  await expect(key(page, "Control")).toHaveAttribute("aria-pressed", "false");
  await page.locator("#ask").tap();
  for (const name of names) await expect(key(page, name)).toBeDisabled();
  await press();
  await page.locator("#stay").tap();
  await expect(key(page, "Up")).toBeEnabled();
  agent.send({ t: "exit", code: 0 });
  await expect(scene(page)).toHaveAttribute("data-scene", "ended");
  await expect(row(page)).toBeHidden();
  await press();
  await page.waitForTimeout(200);
  expect(agent.input).toBe("");
});

test("works from a screen reader, which only clicks", async ({ page, agent, origin }) => {
  await type(page, agent, origin);
  await key(page, "Left").dispatchEvent("click");
  await key(page, "Control").dispatchEvent("click");
  await expect(key(page, "Control")).toHaveAttribute("aria-pressed", "true");
  await page.waitForTimeout(700);
  expect(agent.input).toBe("\u001b[D");
});

test.describe("with the phone keyboard open", () => {
  test.beforeEach(({ page }) =>
    page.addInitScript(() => {
      const seen = Object.assign(new EventTarget(), {
        height: 740,
        pageTop: 0,
        scale: 1,
      });
      Object.defineProperty(window, "visualViewport", { value: seen });
    }),
  );
  const see = (page: Page, seen: { height: number; pageTop?: number; scale?: number }) =>
    page.evaluate((next) => {
      Object.assign(visualViewport!, next);
      visualViewport!.dispatchEvent(new Event("resize"));
    }, seen);

  for (const width of [320, 360, 390, 430]) {
    test(`the row stays above it at ${width}`, async ({ page, agent, origin }) => {
      await page.setViewportSize({ width, height: 740 });
      await type(page, agent, origin);
      await see(page, { height: 740 });
      const before = agent.of("resize").at(-1)!;
      await see(page, { height: 420, pageTop: 60 });
      await expect
        .poll(async () => {
          const box = (await row(page).boundingBox())!;
          return Math.round(box.y + box.height);
        })
        .toBe(480);
      const box = (await row(page).boundingBox())!;
      const term = (await page.locator("#terminal").boundingBox())!;
      expect(term.y + term.height).toBeLessThanOrEqual(box.y);
      expect([box.x, box.width]).toEqual([0, width]);
      for (const name of names) {
        const { x, width: wide, height } = (await key(page, name).boundingBox())!;
        expect(height).toBeGreaterThanOrEqual(44);
        expect(wide).toBeGreaterThanOrEqual(44);
        expect(x + wide).toBeLessThanOrEqual(width);
      }
      await expect
        .poll(() => agent.of("resize").at(-1)!.rows)
        .toBeLessThan(before.rows - 5);
      expect(agent.of("resize").at(-1)!.cols).toBe(before.cols);
      expect((await page.locator(".lip").boundingBox())!.y).toBe(60);
      expect(
        await page.evaluate(() => [
          document.documentElement.scrollWidth,
          scrollX,
          scrollY,
        ]),
      ).toEqual([width, 0, 0]);

      await see(page, { height: 740, pageTop: 0 });
      await expect.poll(() => agent.of("resize").at(-1)!.rows).toBe(before.rows);
    });
  }

  test("one keyboard gives one resize and zoom gives none", async ({
    page,
    agent,
    origin,
  }) => {
    await page.setViewportSize({ width: 390, height: 740 });
    await page.clock.install();
    await type(page, agent, origin);
    await see(page, { height: 740 });
    await page.waitForTimeout(300);
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
    const { length } = agent.of("resize");
    const drawn = () =>
      page.evaluate(
        () =>
          new Promise<void>((resolve) => {
            const observer = new ResizeObserver(() => {
              observer.disconnect();
              resolve();
            });
            observer.observe(document.getElementById("terminal")!);
          }),
      );
    for (let height = 740; height >= 420; height -= 20) {
      await see(page, { height });
      await drawn();
      await page.clock.runFor(16);
    }
    expect(agent.of("resize")).toHaveLength(length);
    await page.clock.runFor(400);
    await expect.poll(() => agent.of("resize").length).toBe(length + 1);
    await see(page, { height: 210, scale: 2 });
    await drawn();
    await page.clock.runFor(400);
    await page.waitForTimeout(100);
    expect(agent.of("resize")).toHaveLength(length + 1);
  });

  test("the keyboard key opens and closes it", async ({ page, agent, origin }) => {
    await page.setViewportSize({ width: 390, height: 740 });
    await type(page, agent, origin);
    await page.evaluate(() => {
      const area = document.querySelector(".xterm-helper-textarea")!;
      const log = (event: Event) => (document.body.dataset.log += ` ${event.type}`);
      document.body.dataset.log = "";
      for (const name of ["focus", "blur"]) area.addEventListener(name, log);
    });
    await key(page, "Control").tap();
    await key(page, "Show keyboard").tap();
    await expect(page.locator("body")).toHaveAttribute("data-log", " blur focus");
    await expect(textarea(page)).toBeFocused();
    await see(page, { height: 420 });
    await key(page, "Hide keyboard").tap();
    await expect(textarea(page)).not.toBeFocused();
    await see(page, { height: 740 });
    await expect(key(page, "Control")).toHaveAttribute("aria-pressed", "true");
    await key(page, "Control C").tap();
    await expect.poll(() => agent.input).toBe("\u0003");
    await expect(textarea(page)).not.toBeFocused();
    await page.setViewportSize({ width: 351, height: 740 });
    await expect(key(page, "Show keyboard")).toBeHidden();
  });

  test("a real keyboard hides the row until the phone keyboard opens", async ({
    page,
    agent,
    origin,
  }) => {
    await page.setViewportSize({ width: 390, height: 740 });
    await type(page, agent, origin);
    await key(page, "Control").tap();
    await page.keyboard.press("Tab");
    await expect(row(page)).toBeHidden();
    await page.keyboard.type("c");
    await expect.poll(() => agent.input).toBe("\tc");
    await see(page, { height: 420 });
    await expect(row(page)).toBeVisible();
    await expect(key(page, "Control")).toHaveAttribute("aria-pressed", "false");
    await page.keyboard.press("Tab");
    await expect(row(page)).toBeVisible();
  });

  test("still shows the terminal sideways", async ({ page, agent, origin }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await type(page, agent, origin);
    await see(page, { height: 180 });
    await expect.poll(() => agent.of("resize").at(-1)!.rows).toBeLessThan(8);
    expect(agent.of("resize").at(-1)!.rows).toBeGreaterThan(2);
    const boxes = [];
    for (const part of ["#look", "#type", "#keys", "#ask"]) {
      const box = (await page.locator(part).boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(181);
      expect(box.x).toBeGreaterThanOrEqual(boxes.at(-1) ?? 0);
      boxes.push(box.x + box.width);
    }
    expect(boxes.at(-1)).toBeLessThanOrEqual(844);
  });
});

test("a finger scrolls back through earlier output", async ({ page, agent, origin }) => {
  await type(page, agent, origin);
  agent.output(Array.from({ length: 200 }, (_, i) => `line ${i}`).join("\r\n"));
  await expect(rows(page)).toContainText("line 199");
  const slide = (by: number) =>
    page.locator(".xterm-screen").evaluate((screen, far) => {
      const { x, y } = screen.getBoundingClientRect();
      const move = (type: string, at: number) =>
        screen.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            isPrimary: true,
            pointerType: "touch",
            clientX: x + 50,
            clientY: y + 200 + at,
          }),
        );
      const parent = document.querySelector("#terminal")!;
      parent.setPointerCapture = () => {};
      move("pointerdown", 0);
      for (let step = 1; step <= 10; step += 1) move("pointermove", (far * step) / 10);
      move("pointerup", far);
    }, by);
  await slide(400);
  await expect(rows(page)).not.toContainText("line 199");
  await slide(-600);
  await expect(rows(page)).toContainText("line 199");
  expect(agent.input).toBe("");
});

test("does not make iPhones zoom in on the terminal", async ({ page, agent, origin }) => {
  await type(page, agent, origin);
  await expect(textarea(page)).toHaveCSS("font-size", "16px");
});

real("works with a real shell", async ({ page, local }) => {
  const { link } = await local("type");
  await page.goto(link);
  await expect(rows(page)).toContainText("ready>");
  await page.keyboard.type("cat");
  await page.keyboard.press("Enter");
  await page.keyboard.type("held");
  await page.keyboard.press("Enter");
  await expect(rows(page)).toContainText(/held.*held/);
  await key(page, "Control").tap();
  await page.keyboard.press("c");
  await expect(rows(page)).toContainText(/\^C.*ready>/);
  await page.keyboard.type("echo $((6*7))");
  await page.keyboard.press("Enter");
  await expect(rows(page)).toContainText("42");
});
