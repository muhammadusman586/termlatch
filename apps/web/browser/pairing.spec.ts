import { expect, type Page } from "@playwright/test";
import { readCheck } from "@termlatch/protocol";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { shownCode, test } from "./mac.js";
import { rows } from "./setup.js";

test.skip(
  ({ browserName }) => browserName === "firefox",
  "Firefox does not reach a WebRTC peer that listens on loopback only",
);

const signals = readCheck('{"t":"stopped"}') !== undefined;
const cutOff = signals
  ? { name: "revoked" }
  : { name: "lost", granted: true, reason: "closed" };
const paired = signals ? ["code", "accepted", "connected"] : ["code", "connected"];
const names = (page: Page) =>
  page.evaluate(() => window.states.map((state) => state.name));
const last = (page: Page) => page.evaluate(() => window.states.at(-1));
const run = async (page: Page, command: string) => {
  await page.keyboard.type(command);
  await page.keyboard.press("Enter");
};

test("pairs with the real agent, types and keeps the key to itself", async ({
  page,
  pair,
}) => {
  const seen: string[] = [];
  page.on("console", (message) => seen.push(message.text()));
  page.on("request", (request) => seen.push(request.url()));
  page.on("websocket", (socket) => {
    seen.push(socket.url());
    socket.on("framesent", ({ payload }) => seen.push(payload.toString()));
    socket.on("framereceived", ({ payload }) => seen.push(payload.toString()));
  });
  await page.addInitScript(() => {
    window.WebSocket = class extends WebSocket {
      constructor(url: string | URL) {
        super(url);
        document.documentElement.dataset.address = location.href;
      }
    };
  });
  const { link, home, agent } = await pair({ mode: "type" }, page);
  const origin = link.slice(0, link.indexOf("#"));
  const key = link.split(".").at(-1)!;
  await page.goto(link);
  await expect.poll(() => last(page)).toEqual({ name: "connected", mode: "type" });
  expect(await names(page)).toEqual(paired);
  await expect(rows(page)).toContainText("ready>");
  await run(page, "touch typed; echo $((6*7))");
  await expect(rows(page)).toContainText("42");
  expect(existsSync(join(home, "typed"))).toBe(true);

  expect(page.url()).toBe(origin);
  await expect(page.locator("html")).toHaveAttribute("data-address", origin);
  const kept = await page.evaluate(() =>
    JSON.stringify([
      { ...localStorage },
      { ...sessionStorage },
      document.cookie,
      history.state,
      window.states,
    ]),
  );
  expect(seen.length).toBeGreaterThan(4);
  for (const text of [...seen, kept, await page.content()])
    expect(text).not.toContain(key);

  agent.revoke();
  await expect.poll(() => last(page)).toEqual(cutOff);
});

test("stops output and input at once when the Mac revokes", async ({ page, pair }) => {
  const { link, home, shells, agent } = await pair({ mode: "type" }, page);
  await page.goto(link);
  await expect(rows(page)).toContainText("ready>");
  await run(page, "while :; do echo flood; done");
  await expect.poll(() => page.evaluate(() => window.received)).toBeGreaterThan(500_000);
  let writes = 0;
  const { write } = shells[0]!;
  shells[0]!.write = (data) => {
    writes += 1;
    write(data);
  };
  agent.revoke();
  await expect.poll(() => last(page)).toEqual(cutOff);
  const received = await page.evaluate(() => window.received);
  await page.evaluate(() =>
    window.pairing!.type(new TextEncoder().encode("\u0003touch late\r")),
  );
  await page.keyboard.type("x");
  await agent.done;
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.received)).toBe(received);
  expect(writes).toBe(0);
  expect(existsSync(join(home, "late"))).toBe(false);
  expect(await names(page)).toEqual([...paired, cutOff.name]);
});

test("keeps output flowing and stops typing after a second, view grant", async ({
  page,
  pair,
}) => {
  const { link, home, agent } = await pair({ mode: "type" }, page);
  await page.goto(link);
  await expect(rows(page)).toContainText("ready>");
  await run(page, "for i in {1..150000}; do echo line $i; done; echo the end");
  await expect.poll(() => page.evaluate(() => window.received)).toBeGreaterThan(300_000);
  agent.viewOnly();
  await expect.poll(() => last(page)).toEqual({ name: "connected", mode: "view" });
  await page.evaluate(() =>
    window.pairing!.type(new TextEncoder().encode("touch viewer\r")),
  );
  await expect(rows(page)).toContainText("the end", { timeout: 30_000 });
  await page.waitForTimeout(300);
  expect(existsSync(join(home, "viewer"))).toBe(false);
});

test("sends nothing when only viewing was allowed", async ({ page, pair }) => {
  const { link, home } = await pair({ mode: "view" }, page);
  await page.goto(link);
  await expect.poll(() => last(page)).toEqual({ name: "connected", mode: "view" });
  await expect(rows(page)).toContainText("ready>");
  await page.evaluate(() =>
    window.pairing!.type(new TextEncoder().encode("touch viewer\r")),
  );
  await page.waitForTimeout(300);
  expect(existsSync(join(home, "viewer"))).toBe(false);
});

test("shows how the shell ended", async ({ page, pair }) => {
  const { link } = await pair({ mode: "type" }, page);
  await page.goto(link);
  await expect(rows(page)).toContainText("ready>");
  await run(page, "exit 3");
  await expect.poll(() => last(page)).toMatchObject({ name: "ended", code: 3 });
});

test("leaves when asked and stops the shell", async ({ page, pair }) => {
  const { link, agent } = await pair({ mode: "type" }, page);
  await page.goto(link);
  await expect(rows(page)).toContainText("ready>");
  await page.evaluate(() => window.pairing!.leave());
  await agent.done;
  expect(await last(page)).toEqual({ name: "left" });
});

test("fails on a wrong code and opens no shell", async ({ page, pair }) => {
  const { link, shells, agent } = await pair({ code: "none", mode: "type" }, page);
  await page.goto(link);
  await expect.poll(() => last(page)).toEqual({ name: "failed" });
  expect(await agent.done).toBeUndefined();
  expect(shells).toEqual([]);
});

test("tells a second browser that the link is busy", async ({ page, pair }) => {
  const { link, agent } = await pair({ mode: "type", hold: true }, page);
  const second = await page.context().newPage();
  await page.goto(link);
  await shownCode(page);
  await second.goto(link);
  await expect.poll(() => last(second)).toEqual({ name: "busy" });
  agent.revoke();
});
