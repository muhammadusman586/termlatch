import { chromium } from "@playwright/test";
import { describe, expect, it, onTestFinished } from "vitest";
import { expectScene } from "./support/browsers.ts";
import { alive, PROMPT_TEXT, launchAgent } from "./support/agent.ts";
import { connect } from "./support/client.ts";

const slow = process.env["TERMLATCH_SLOW"] === "1";

describe.skipIf(!slow)("real timers", () => {
  it("denies when nobody answers for a minute and ignores a late answer", async () => {
    const agent = await launchAgent();
    const client = connect(agent);
    await client.opened;
    client.hello(agent.token);
    await agent.waitFor(PROMPT_TEXT);
    await new Promise((resolve) => setTimeout(resolve, 61_000));
    agent.write("type\r");
    await client.closed;
    expect(client.frames.texts).toEqual([{ t: "denied" }]);
    expect(agent.shellPids()).toEqual([]);
  }, 120_000);

  it("stops the shell one minute after the page went away, not before", async () => {
    const browser = await chromium.launch();
    onTestFinished(() => browser.close());
    const page = await browser.newPage();
    const agent = await launchAgent();
    await page.goto(agent.link);
    await agent.approve("type");
    await expectScene(page, "typing");
    const shells = agent.shellPids();
    await page.close();
    await new Promise((resolve) => setTimeout(resolve, 55_000));
    expect(agent.hasExited()).toBe(false);
    expect(alive(shells[0]!)).toBe(true);
    await Promise.race([
      agent.exited,
      new Promise((resolve) => setTimeout(resolve, 10_000)),
    ]);
    expect(agent.hasExited()).toBe(true);
    expect(alive(shells[0]!)).toBe(false);
  }, 120_000);

  it("stops listening after five minutes and refuses the invitation", async () => {
    const agent = await launchAgent();
    await new Promise((resolve) => setTimeout(resolve, 5 * 60_000 + 5000));
    expect(agent.hasExited()).toBe(true);
    const client = connect(agent);
    expect(await client.opened).toBe(false);
    expect(agent.output()).not.toContain(PROMPT_TEXT);
  }, 400_000);
});
