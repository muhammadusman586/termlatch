import { expect } from "@playwright/test";
import { drag, middle, mood, scrolled, seated, show, test } from "./setup.js";

const PLACE_SAVED = 500;

test.beforeEach(({ page }) => page.goto("/"));

test("pulls the terminal over and runs pretend commands", async ({ page }) => {
  await expect(mood(page)).toHaveText("Nothing plugged in");
  await page.locator(".pull").click();
  await expect(mood(page)).toHaveText("Typing");
  const log = page.getByRole("log");
  const line = page.locator("#line");
  await expect(log).toContainText("41 passed");
  await expect(line).toBeFocused();

  const run = async (command: string) => {
    await line.fill(command);
    await line.press("Enter");
  };
  await run("clear");
  await expect(log).toBeEmpty();
  await run("ls");
  await expect(log).toContainText("notes.txt  package.json  queue.ts  test");
  await run("cat constructor");
  await expect(log).toContainText("cat: constructor: No such file");
  await run("sudo");
  await expect(log).toContainText("zsh: command not found: sudo");
  await line.press("ArrowUp");
  await expect(line).toHaveValue("sudo");
  await page.getByRole("button", { name: "git status" }).click();
  await expect(log).toContainText("On branch retry-queue");
  await run("exit");
  await expect.poll(() => scrolled(page)).toBe(0);
  await expect(mood(page)).toHaveText("Nothing plugged in");
});

test("pulling the plug by hand brings the terminal too", async ({ page }) => {
  await expect
    .poll(async () => (await middle(page.locator(".grab-over"))).x, { timeout: 60_000 })
    .toBeGreaterThan(1000);
  const { x, y } = await middle(page.locator(".grab-over"));
  await drag(page, ".grab-over", { x: x - 120, y: y + 80 });
  await expect(mood(page)).toHaveText("Typing");
});

test("refuses wrong digits and takes the right ones", async ({ page }) => {
  const code = page.locator("#code");
  const says = page.locator("#says");
  await code.focus();
  await page.keyboard.type("12x34");
  await expect(says).toContainText("That is not it.");
  await expect(code).toHaveValue("");
  await expect(page.locator(".hold")).not.toHaveAttribute("data-match");
  await page.keyboard.type("0472");
  await expect(says).toHaveText("They match. Now choose view or type.");
  await expect(page.locator(".hold")).toHaveAttribute("data-match");
  await expect(page.locator(".wells b")).toHaveText(["0", "4", "7", "2"]);

  await page.getByRole("button", { name: "Start over" }).click();
  await expect(says).toHaveText("Type the four digits from the other device.");
  await expect(code).toHaveValue("");
  await page.getByRole("button", { name: "Fill them in" }).click();
  await expect(says).toContainText("They match.");
});

test("Look refuses typing and Type accepts it", async ({ page }) => {
  const line = page.locator("#try");
  const out = page.locator(".bar output");
  const look = page.locator('.words [data-mode="look"]');
  const type = page.locator('.words [data-mode="type"]');
  await show(page, ".modes");
  await expect(look).toHaveAttribute("aria-pressed", "true");
  await seated(page, ".grab-modes", '.words [data-mode="look"] .port');
  await line.focus();
  await page.keyboard.type("ls");
  await expect(line).toHaveValue("");
  await expect(out).toHaveText("Nothing was sent. This one only looks.");

  await type.click();
  await expect(type).toHaveAttribute("aria-pressed", "true");
  await expect(look).toHaveAttribute("aria-pressed", "false");
  await expect(out).toBeEmpty();
  await line.focus();
  await page.keyboard.type("whoami");
  await expect(line).toHaveValue("whoami");
  await page.keyboard.press("Enter");
  await expect(out).toHaveText("you");
  await seated(page, ".grab-modes", '.words [data-mode="type"] .port');

  await drag(page, ".grab-modes", await middle(look.locator(".port")));
  await expect(look).toHaveAttribute("aria-pressed", "true");
});

test("Ctrl C stops the count and it can run again", async ({ page }) => {
  await page.clock.install();
  await page.goto("/");
  const count = page.locator(".count");
  const key = page.locator(".out .cap");
  const again = page.getByRole("button", { name: "Run it again" });
  await show(page, ".out");
  await expect(count).not.toHaveText("418 of 900");
  await key.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".out .mood")).toHaveText("Cut off");
  await expect(page.locator(".out .says")).toContainText("Cut off.");
  await expect(key).toBeDisabled();
  await expect(again).toBeFocused();
  const stopped = await count.textContent();
  await page.clock.runFor(1_000);
  await expect(count).toHaveText(stopped!);

  await page.keyboard.press("Enter");
  await expect(page.locator(".out .mood")).toHaveText("Typing");
  await expect(key).toBeFocused();
  await expect(again).toBeHidden();
});

test("pulling the last plug far enough cuts it off", async ({ page }) => {
  await show(page, ".out");
  await seated(page, ".grab-out", ".out .port");
  const port = await middle(page.locator(".out .port"));
  await drag(page, ".grab-out", { x: port.x - 200, y: port.y + 60 });
  await expect(page.locator(".out .mood")).toHaveText("Cut off");
});

test("the last button starts the story again", async ({ page }) => {
  await show(page, ".end");
  await page.locator(".more").click();
  await expect.poll(() => scrolled(page)).toBe(0);
  await expect(page.locator(".pull")).toBeFocused();
  await expect(mood(page)).toHaveText("Nothing plugged in");
});

test("jumps and reloads end in the same place", async ({ page }) => {
  const plug = () =>
    page.locator(".grab-over").evaluate(async (node) => {
      for (let frame = 0; frame < 3; frame++) await new Promise(requestAnimationFrame);
      return node.style.transform.match(/[\d.]+/g)!.map(Number);
    });
  const settled = async (scene: string) => {
    await expect(mood(page)).toHaveText(scene);
    let last = "";
    await expect
      .poll(
        async () => {
          const now = String((await plug()).map(Math.round));
          const same = now === last;
          last = now;
          return same;
        },
        { timeout: 60_000 },
      )
      .toBe(true);
    return plug();
  };
  await show(page, ".here");
  const first = await settled("Typing");

  await show(page, ".stands");
  const place = await scrolled(page);
  expect(place).toBeGreaterThan(3000);
  await page.waitForTimeout(PLACE_SAVED);
  await page.reload();
  await expect.poll(() => scrolled(page)).toBe(place);

  await show(page, ".here");
  const second = await settled("Typing");
  first.forEach((at, i) => expect(Math.abs(at - second[i]!)).toBeLessThan(3));
  await page.evaluate(() => scrollTo(0, 0));
  await expect(mood(page)).toHaveText("Nothing plugged in");
});
