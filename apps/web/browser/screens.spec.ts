import { expect, type Page } from "@playwright/test";
import { shownCode, test } from "./mac.js";
import { paste, rows, scene, status } from "./setup.js";

test.use({ site: "page" });
test.skip(
  ({ browserName }) => browserName === "firefox",
  "Firefox does not reach a WebRTC peer that listens on loopback only",
);

const shows = (page: Page, name: string) =>
  expect(scene(page)).toHaveAttribute("data-scene", name);
const reads = (page: Page, text: string) =>
  expect(page.getByText(text).filter({ visible: true }).first()).toBeVisible();
const fits = async (page: Page, width: number) =>
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(width);

for (const width of [1280, 390]) {
  test.describe(`at ${width}`, () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 800 } });

    test("shows the digits, then the question, then the terminal", async ({
      page,
      pair,
    }) => {
      const mac = await pair({ mode: "type", hold: "mode" }, page);
      await page.goto(mac.link);
      await shows(page, "accepted");
      await reads(page, "The digits match.");
      await reads(page, "What may this page do?");
      await reads(page, "run commands as you");
      await expect(page.locator("#port-wait")).not.toHaveClass(/shut/);
      await expect(page.locator("#caps b")).toHaveCount(0);
      await fits(page, width);
      mac.answer();
      await shows(page, "typing");
      await expect(rows(page)).toContainText("ready>");
      await page.keyboard.type("echo $((6*7))");
      await page.keyboard.press("Enter");
      await expect(rows(page)).toContainText("42");
    });

    test("keeps the digits out of everything but the card", async ({ page, pair }) => {
      const logs: string[] = [];
      page.on("console", (message) => logs.push(message.text()));
      const mac = await pair({ mode: "view", hold: "code" }, page);
      await page.goto(mac.link);
      const code = await shownCode(page);
      const label = `Your digits: ${[...code].join(" ")}`;
      await shows(page, "code");
      await expect(page.getByRole("img", { name: label, exact: true })).toBeVisible();
      await expect(status(page)).toContainText(label);
      await expect(page.locator("#caps b")).toHaveText([...code]);
      await expect(page.locator("#port-wait")).toHaveClass(/shut/);
      await reads(page, "Then press return.");
      await reads(page, "A wrong code ends this link.");
      await expect(page).toHaveTitle(/^Type this on your Mac\./);
      expect(await page.title()).not.toMatch(/\d/);
      expect(page.url()).toBe(mac.link.slice(0, mac.link.indexOf("#")));
      const key = page.locator("#caps b").first();
      expect((await key.boundingBox())!.height).toBe(width === 390 ? 112 : 168);
      await expect(key).toHaveCSS("font-size", width === 390 ? "82px" : "116px");
      await fits(page, width);
      const kept = await page.evaluate(() =>
        JSON.stringify([{ ...localStorage }, { ...sessionStorage }, history.state]),
      );
      expect(kept).toBe("[{},{},null]");
      expect(logs.join()).not.toContain(code);

      mac.answer();
      await shows(page, "looking");
      await expect(page.locator("#caps")).toBeEmpty();
      await expect(page.locator("#caps")).not.toHaveAttribute("aria-label");
      expect(await page.content()).not.toContain("Your digits");
    });

    test("explains a failed try", async ({ page, pair }) => {
      const mac = await pair({ mode: "type", code: "none" }, page);
      await page.goto(mac.link);
      await shows(page, "failed");
      await reads(page, "It did not plug in.");
      await reads(page, "No terminal was opened.");
      await reads(page, "Run the command again on your Mac, then open the new link.");
      await expect(page.locator("#port-wait")).toHaveClass(/shut/);
      await fits(page, width);
    });

    test("explains a link that is taken", async ({ page, pair }) => {
      const mac = await pair({ mode: "type", hold: "code" }, page);
      await page.goto(mac.link);
      await shownCode(page);
      const second = await page.context().newPage();
      await second.setViewportSize(page.viewportSize()!);
      await second.goto(mac.link);
      await shows(second, "busy");
      await reads(second, "This link is taken.");
      await reads(second, "Never type digits you cannot see on your own screen.");
      await expect(second.locator("#caps")).toBeEmpty();
      await fits(second, width);
    });

    test("says a paste was too big and keeps typing", async ({ page, pair }) => {
      const { link, shells } = await pair({ mode: "type" }, page);
      await page.goto(link);
      await expect(rows(page)).toContainText("ready>");
      let written = "";
      const { write } = shells[0]!;
      shells[0]!.write = (data) => {
        written += new TextDecoder().decode(data);
        write(data);
      };
      const refused = "That paste was too big, so nothing was sent.";
      await paste(page, "x".repeat(3_000_000));
      await reads(page, refused);
      await expect(status(page)).toHaveText(refused);
      await expect(page.locator(".xterm-helper-textarea")).toBeFocused();
      await shows(page, "typing");
      await fits(page, width);
      await page.keyboard.type("echo $((6*7))");
      await page.keyboard.press("Enter");
      await expect(rows(page)).toContainText("42");
      expect(written).toBe("echo $((6*7))\r");
      await expect(page.locator("#note")).toBeHidden();
      await expect(status(page)).not.toHaveText(refused);
      await expect(page.locator(".xterm-helper-textarea")).toBeFocused();
    });

    test("clears the terminal when the Mac revokes", async ({ page, pair }) => {
      const mac = await pair({ mode: "type" }, page);
      await page.goto(mac.link);
      await expect(rows(page)).toContainText("ready>");
      await page.keyboard.type("echo secret");
      await page.keyboard.press("Enter");
      await expect(rows(page)).toContainText(/secret.*secret.*ready>/);
      mac.agent.revoke();
      await shows(page, "revoked");
      await reads(page, "Your Mac pulled the plug.");
      await expect(page.locator("#mood")).toHaveText("Not connected");
      await expect(page.locator("#terminal")).toBeEmpty();
      await page.setViewportSize({ width: width - 20, height: 700 });
      await page.waitForTimeout(300);
      await expect(page.locator("#terminal")).toBeEmpty();
      expect(await page.content()).not.toContain("secret");
      await expect(page.locator("#look")).toBeDisabled();
      await expect(page.locator("#type")).toBeDisabled();
      await expect(page.locator("#ask")).toBeHidden();
    });
  });
}

test("shows reaching only when it takes a while", async ({ page, pair }) => {
  const mac = await pair({ mode: "type" }, page);
  await page.addInitScript(() => {
    window.WebSocket = class extends EventTarget {
      close() {}
    } as unknown as typeof WebSocket;
  });
  await page.goto(mac.link);
  await expect(page.locator("#wait")).toBeHidden();
  await shows(page, "reaching");
  await reads(page, "Next, four digits appear here.");
  await expect(page.locator("#card")).toBeHidden();
});

test("sends a paste of 1,000,000 bytes whole", async ({ page, pair }) => {
  const { link, shells } = await pair({ mode: "type" }, page);
  await page.goto(link);
  await expect(rows(page)).toContainText("ready>");
  let written = "";
  shells[0]!.write = (data) => (written += new TextDecoder().decode(data));
  const text = Array.from({ length: 125_000 }, (_, i) => `${i}`.padStart(8, "0")).join(
    "",
  );
  await paste(page, text);
  await expect.poll(() => written.length).toBeGreaterThanOrEqual(text.length);
  expect(written.replace(/^\u001b\[200~|\u001b\[201~$/g, "") === text).toBe(true);
  await expect(page.locator("#note")).toBeHidden();
  await shows(page, "typing");
});

test("disconnects from the page and keeps the last screen", async ({ page, pair }) => {
  const mac = await pair({ mode: "type" }, page);
  await page.goto(mac.link);
  await expect(rows(page)).toContainText("ready>");
  await page.locator("#ask").click();
  await page.locator("#leave").click();
  await shows(page, "left");
  await expect(rows(page)).toContainText("ready>");
  await mac.agent.done;
});

test("starts again with a new link in the same tab", async ({ page, pair }) => {
  const first = await pair({ mode: "type", code: "none" }, page);
  await page.goto(first.link);
  await shows(page, "failed");
  const second = await pair({ mode: "view", hold: "mode" }, page);
  await page.evaluate((hash) => (location.hash = hash), new URL(second.link).hash);
  await shows(page, "accepted");
  second.answer();
  await shows(page, "looking");
});
