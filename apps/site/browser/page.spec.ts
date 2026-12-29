import { expect } from "@playwright/test";
import { mood, scrolled, show, test } from "./setup.js";

const titles = [
  "Your Mac is over there",
  "Its terminal is here.",
  "You hold the other end.",
  "Look, or type.",
  "Two ends. No middle.",
  "Done? Pull it out.",
  "What works, and what is still a plan.",
  "What it is made of.",
  "Go on, one more time.",
];
const fields = { light: "rgb(182, 162, 244)", dark: "rgb(44, 26, 84)" };

test("is served with the strict policy", async ({ page }) => {
  const response = await page.goto("/");
  const policy = response!.headers()["content-security-policy"]!;
  expect(policy).toContain("default-src 'none'");
  expect(policy).not.toMatch(/unsafe|connect-src|https?:|\*/);
  await expect(page.locator("html")).toHaveClass("drawn");
  await expect(page.locator("style, [style*='url'], script:not([src])")).toHaveCount(0);
});

test("keeps its labels and hides what is not public", async ({ page }) => {
  await page.goto("/");
  for (const name of [".here .lip", ".slab .lip", ".panel .lip", ".bar form", ".band"]) {
    await expect(page.locator(name)).toContainText("Pretend");
  }
  await expect(page.locator(".code")).toBeHidden();
  await expect(page.locator(".code")).not.toHaveAttribute("href");
  await expect(page.locator("a[href]")).toHaveCount(1);
  await expect(page.locator("body")).not.toContainText(/usman/i);
});

for (const [width, height] of [
  [360, 740],
  [390, 844],
  [768, 1024],
  [1280, 800],
  [1920, 1080],
] as const) {
  test(`fits ${width} px in both themes`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await page.goto("/");
      await page.evaluate(() => document.fonts.ready);
      await expect(page.locator("body")).toHaveCSS("background-color", fields[theme]);
      const wide = await page.evaluate(() => {
        scrollTo(500, 0);
        const parts = document.querySelectorAll("h1 span, h2, h3, p, li, button, input");
        const outside = [...parts].filter((part) => {
          const { left, right } = part.getBoundingClientRect();
          return left < 0 || right > document.documentElement.clientWidth;
        });
        return { moved: scrollX, outside: outside.map((part) => part.outerHTML) };
      });
      expect(wide).toEqual({ moved: 0, outside: [] });
    }
  });
}

test("stands still with reduced motion and still works", async ({ page }) => {
  await page.clock.install();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(mood(page)).toHaveText("Typing");
  await expect(page.getByRole("log")).toContainText("41 passed");
  const tall = await page
    .locator(".inside")
    .evaluate((node) => node.clientHeight / innerHeight);
  expect(tall).toBeLessThan(1.1);
  await expect(page.locator(".frame")).toHaveAttribute("style", /--open: ?1/);

  const still = () =>
    page
      .locator(".cord")
      .evaluate((node) => (node as HTMLCanvasElement).toDataURL().length);
  await show(page, ".out");
  await expect(page.locator(".cord")).not.toHaveAttribute("style", /translateY\(0px\)/);
  const before = await still();
  await page.clock.runFor(1_000);
  await expect(page.locator(".count")).toHaveText("418 of 900");
  expect(await still()).toBe(before);
  await page.locator(".out .cap").click();
  await expect(page.locator(".out .mood")).toHaveText("Cut off");

  await page.locator("#code").focus();
  await page.keyboard.type("0472");
  await expect(page.locator("#says")).toContainText("They match.");
  await page.locator(".more").click();
  await expect.poll(() => scrolled(page)).toBe(0);
  await page.locator(".pull").click();
  const top = await page
    .locator(".here")
    .evaluate((node) => node.getBoundingClientRect().top);
  expect(Math.abs(top)).toBeLessThan(2);
});

test("the keyboard reaches everything in order", async ({ page, browserName }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.getByRole("log")).toContainText("41 passed");
  const next =
    browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
  const wanted = [
    ".skip",
    ".pull",
    "#line",
    "#code",
    ".fill",
    '.words [data-mode="look"]',
    '.words [data-mode="type"]',
    "#try",
    ".cap",
    ".more",
  ];
  const reached: string[] = [];
  for (let press = 0; press < 25 && reached.at(-1) !== ".more"; press++) {
    await page.keyboard.press(next);
    const found = await page.evaluate(
      (names) => names.find((name) => document.activeElement?.matches(name)),
      wanted,
    );
    if (found) reached.push(found);
  }
  expect(reached).toEqual(wanted);
});

test.describe("without scripts", () => {
  test.use({ javaScriptEnabled: false });

  test("shows all the text", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(titles[0]!);
    await expect(page.getByRole("heading", { level: 2 })).toHaveText(titles.slice(1));
    await expect(page.locator(".word")).not.toHaveCSS("color", "rgba(0, 0, 0, 0)");
    for (const name of [".core p", ".works li", ".plans li", ".made > p", ".out .says"]) {
      for (const part of await page.locator(name).all()) await expect(part).toBeVisible();
    }
    await expect(page.locator(".core")).not.toHaveCSS("opacity", "0");
  });
});
