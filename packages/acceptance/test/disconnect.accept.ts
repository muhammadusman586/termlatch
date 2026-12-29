import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { describe, expect, it, onTestFinished } from "vitest";
import { alive, launchAgent, listeners, pidsOf, running } from "./support/agent.ts";
import {
  browserNames,
  expectPage,
  expectScene,
  rows,
  useBrowser,
} from "./support/browsers.ts";
import { waitUntil } from "./support/client.ts";

const asking = (page: Page) => page.locator("html");

const causes = [
  "the Disconnect button",
  "closing the page for a minute",
  "Ctrl+C on the Mac",
] as const;

describe.each(browserNames)("%s: Disconnect and Look or Type", (name) => {
  const browsers = useBrowser(name);

  it("asks once before Disconnect and keeps the shell when you stay", async () => {
    const agent = await launchAgent();
    const page = await browsers.page();
    await page.goto(agent.link);
    await agent.approve("type");
    await expectScene(page, "typing");

    await page.locator("#ask").click();
    await expectPage(asking(page)).toHaveAttribute("data-asking", "");
    await expectPage(page.locator("#leave")).toBeVisible();
    await expectPage(page.locator("#mood")).toHaveText("This stops the shell");
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(agent.hasExited()).toBe(false);
    expect(agent.shellPids()).toHaveLength(1);

    await page.locator("#stay").click();
    await expectPage(asking(page)).not.toHaveAttribute("data-asking", "");
    await expectScene(page, "typing");
    await page.keyboard.type("echo back-$((3*4))");
    await page.keyboard.press("Enter");
    await expectPage(rows(page)).toContainText("back-12");

    await page.locator("#ask").click();
    await expectPage(page.locator("#leave")).toBeVisible();
    await page.keyboard.press("Escape");
    await expectPage(asking(page)).not.toHaveAttribute("data-asking", "");
    await expectScene(page, "typing");
    expect(agent.hasExited()).toBe(false);
  });

  describe.each(causes.map((cause, index) => ({ cause, index })))(
    "background jobs after $cause",
    ({ index }) => {
      it("are stopped, and the agent and its shell end", async () => {
        const base = 40000 + Math.floor(Math.random() * 20000) * 4;
        const jobs = [`sleep ${base + 1}`, `sleep ${base + 2}`];
        const detached = `sleep ${base + 3}`;
        onTestFinished(() => {
          try {
            execFileSync("pkill", ["-f", detached]);
          } catch {
            return;
          }
        });
        const agent = await launchAgent({ shiftable: true, env: { SHIFT_TIMERS: "1" } });
        const page = await browsers.page();
        await page.goto(agent.link);
        await agent.approve("type");
        await expectScene(page, "typing");
        const shells = agent.shellPids();
        expect(shells).toHaveLength(1);

        for (const line of [
          `${jobs[0]} &`,
          `sh -c 'kill -STOP $$; exec ${jobs[1]}' &`,
          `nohup ${detached} >/dev/null 2>&1 &`,
        ]) {
          await page.keyboard.type(line);
          await page.keyboard.press("Enter");
        }
        for (const command of [...jobs, detached])
          expect(await waitUntil(() => running(command), 8000), command).toBe(true);
        const detachedPids = pidsOf(detached);
        expect(detachedPids).toHaveLength(1);

        if (index === 0) {
          await page.locator("#ask").click();
          await page.locator("#leave").click();
          await expectScene(page, "left", 3000);
        } else if (index === 1) {
          await page.close();
          await new Promise((resolve) => setTimeout(resolve, 1000));
          expect(agent.hasExited()).toBe(false);
          agent.expire();
        } else {
          agent.write("\u0003");
          await expectScene(page, "lost", 3000);
        }

        await Promise.race([agent.exited, new Promise((r) => setTimeout(r, 5000))]);
        expect(agent.hasExited()).toBe(true);
        expect(await waitUntil(() => !alive(shells[0]!), 3000)).toBe(true);
        for (const command of jobs)
          expect(await waitUntil(() => !running(command), 3000), command).toBe(true);
        expect(alive(detachedPids[0]!), `${detached} (pid ${detachedPids[0]}) died`).toBe(
          true,
        );
        expect(listeners([agent.pid])).toEqual([]);
      });
    },
  );

  it("sends nothing while Look is plugged in and types again after Type", async () => {
    const agent = await launchAgent();
    const page = await browsers.page();
    await page.goto(agent.link);
    await agent.approve("type");
    await expectScene(page, "typing");

    await page.locator("#look").click();
    await expectScene(page, "holding");
    await page.keyboard.type("echo held > held.txt");
    await page.keyboard.press("Enter");
    await expectPage(page.locator("#note")).toContainText("Plug into Type first");
    await new Promise((resolve) => setTimeout(resolve, 800));
    expect(existsSync(join(agent.dir, "held.txt"))).toBe(false);
    await expectPage(rows(page)).not.toContainText("held");

    await page.locator("#type").click();
    await expectScene(page, "typing");
    await page.keyboard.type("echo sent > sent.txt");
    await page.keyboard.press("Enter");
    expect(await waitUntil(() => existsSync(join(agent.dir, "sent.txt")), 8000)).toBe(
      true,
    );
    expect(existsSync(join(agent.dir, "held.txt"))).toBe(false);
  });

  it("refuses Type when the Mac allowed looking only", async () => {
    const agent = await launchAgent();
    const page = await browsers.page();
    await page.goto(agent.link);
    await agent.approve("view");
    await expectScene(page, "looking");
    await expectPage(page.locator("#type")).toHaveAttribute("aria-disabled", "true");

    await page.locator("#type").click({ force: true });
    await expectPage(page.locator("#note")).toContainText("allowed looking only");
    await expectScene(page, "looking");
    await page.locator("#look").click();
    await expectScene(page, "looking");
    await page.keyboard.type("echo viewer > viewer.txt");
    await page.keyboard.press("Enter");
    await new Promise((resolve) => setTimeout(resolve, 800));
    expect(existsSync(join(agent.dir, "viewer.txt"))).toBe(false);
    expect(agent.shellPids()).toHaveLength(1);
  });
});
