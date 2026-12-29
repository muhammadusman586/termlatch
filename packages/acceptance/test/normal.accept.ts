import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { alive, launchAgent, listeners } from "./support/agent.ts";
import {
  browserNames,
  detail,
  expectPage,
  rows,
  title,
  useBrowser,
} from "./support/browsers.ts";
import { waitUntil } from "./support/client.ts";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const running = (command: string) => {
  try {
    return execFileSync("pgrep", ["-f", command], { encoding: "utf8" }).trim() !== "";
  } catch {
    return false;
  }
};

describe.each(browserNames)("%s: normal use", (name) => {
  const browsers = useBrowser(name);

  it("waits for approval typed into the launching terminal, then runs a new shell", async () => {
    const agent = await launchAgent();
    const page = await browsers.page();
    const requests: string[] = [];
    page.on("request", (request) =>
      requests.push(request.url(), JSON.stringify(request.headers())),
    );
    await page.goto(agent.link);
    await expectPage(title(page)).toHaveText("Waiting for approval");
    await agent.waitFor("Allow access to a new shell?");
    expect(agent.shellPids()).toEqual([]);
    expect(page.url()).toBe(`http://${agent.host}/`);

    await agent.approve("type");
    await expectPage(title(page)).toHaveText("Connected");
    await expectPage(detail(page)).toHaveText("You can type.");
    expect(agent.shellPids()).toHaveLength(1);

    await page.keyboard.type("echo sum-$((20+22))");
    await page.keyboard.press("Enter");
    await expectPage(rows(page)).toContainText("sum-42");

    expect(requests.join("\n")).not.toContain(agent.token);
    expect(agent.output().split(agent.token)).toHaveLength(2);
    expect(
      await page.evaluate(() => [
        { ...localStorage },
        { ...sessionStorage },
        document.cookie,
      ]),
    ).toEqual([{}, {}, ""]);
  });

  it("sends Unicode bytes, Ctrl+C and the new size to the shell", async () => {
    const agent = await launchAgent();
    const page = await browsers.page();
    await page.goto(agent.link);
    await agent.approve("type");
    await expectPage(title(page)).toHaveText("Connected");

    await page.keyboard.type("printf '%s' ");
    await page.keyboard.insertText("'é 漢字 👋'");
    await page.keyboard.type(" > unicode.txt");
    await page.keyboard.press("Enter");
    await expect.poll(() => existsSync(join(agent.dir, "unicode.txt"))).toBe(true);
    await expect
      .poll(() => readFileSync(join(agent.dir, "unicode.txt"), "utf8"))
      .toBe("é 漢字 👋");

    await page.keyboard.type("sleep 31337");
    await page.keyboard.press("Enter");
    await expect.poll(() => running("sleep 31337")).toBe(true);
    await page.keyboard.press("Control+c");
    await expect.poll(() => running("sleep 31337")).toBe(false);
    await page.keyboard.type("echo after-$((6*7))");
    await page.keyboard.press("Enter");
    await expectPage(rows(page)).toContainText("after-42");

    const size = async () => {
      await page.keyboard.type("stty size > size.txt");
      await page.keyboard.press("Enter");
      await waitUntil(() => existsSync(join(agent.dir, "size.txt")));
      await sleep(150);
      const text = readFileSync(join(agent.dir, "size.txt"), "utf8").trim();
      execFileSync("rm", [join(agent.dir, "size.txt")]);
      return text.split(" ").map(Number) as [number, number];
    };
    const wide = await size();
    await page.setViewportSize({ width: 390, height: 700 });
    await sleep(500);
    const narrow = await size();
    expect(narrow[1]).toBeLessThan(wide[1]);
    expect(narrow[1]).toBeLessThan(60);
    expect(wide[1]).toBeGreaterThan(80);
  });

  it("shows the end of a very large output and stays usable", async () => {
    const agent = await launchAgent();
    const page = await browsers.page();
    await page.goto(agent.link);
    await agent.approve("type");
    await expectPage(title(page)).toHaveText("Connected");
    await page.keyboard.type("seq 1 400000; echo end-$((6*7))");
    await page.keyboard.press("Enter");
    await expectPage(rows(page)).toContainText("end-42", { timeout: 40_000 });
    await expectPage(rows(page)).toContainText("400000");
    await page.keyboard.type("echo still-$((4*5))");
    await page.keyboard.press("Enter");
    await expectPage(rows(page)).toContainText("still-20");
  });

  it("disconnects at once when the command is stopped", async () => {
    const agent = await launchAgent();
    const page = await browsers.page();
    await page.goto(agent.link);
    await agent.approve("type");
    await expectPage(title(page)).toHaveText("Connected");
    await page.keyboard.type("sleep 31338");
    await page.keyboard.press("Enter");
    await expect.poll(() => running("sleep 31338")).toBe(true);
    const shells = agent.shellPids();
    expect(shells).toHaveLength(1);

    const started = Date.now();
    agent.write("\u0003");
    await expectPage(title(page)).toHaveText("Connection lost", { timeout: 3000 });
    expect(Date.now() - started).toBeLessThan(3000);
    await agent.exited;
    expect(await waitUntil(() => !alive(shells[0]!), 3000)).toBe(true);
    expect(await waitUntil(() => !running("sleep 31338"), 3000)).toBe(true);
    const refused = await fetch(`http://${agent.host}/`).then(
      () => false,
      () => true,
    );
    expect(refused).toBe(true);
    expect(listeners([agent.pid])).toEqual([]);
  });

  it("ends the agent and the shell when the page is closed", async () => {
    const agent = await launchAgent();
    const page = await browsers.page();
    await page.goto(agent.link);
    await agent.approve("type");
    await expectPage(title(page)).toHaveText("Connected");
    const shells = agent.shellPids();
    await page.close();
    await Promise.race([agent.exited, sleep(5000)]);
    expect(agent.hasExited()).toBe(true);
    expect(await waitUntil(() => !alive(shells[0]!), 3000)).toBe(true);
  });

  it("shows exit of the shell and ends the session", async () => {
    const agent = await launchAgent();
    const page = await browsers.page();
    await page.goto(agent.link);
    await agent.approve("type");
    await expectPage(title(page)).toHaveText("Connected");
    await page.keyboard.type("exit 3");
    await page.keyboard.press("Enter");
    await expectPage(title(page)).toHaveText("Ended");
    await expectPage(detail(page)).toContainText("exited with code 3");
    await Promise.race([agent.exited, sleep(5000)]);
    expect(agent.hasExited()).toBe(true);
  });

  it("denies when the owner presses Return and creates no shell", async () => {
    const agent = await launchAgent();
    const page = await browsers.page();
    await page.goto(agent.link);
    await agent.deny();
    await expectPage(title(page)).toHaveText("Not allowed");
    expect(agent.shellPids()).toEqual([]);
    await Promise.race([agent.exited, sleep(5000)]);
    expect(agent.hasExited()).toBe(true);
  });

  it("shows view only mode and ignores what the viewer types", async () => {
    const agent = await launchAgent();
    const page = await browsers.page();
    await page.goto(agent.link);
    await agent.approve("view");
    await expectPage(title(page)).toHaveText("Connected, view only");
    await expectPage(rows(page)).toContainText("ready>");
    await page.locator(".xterm-screen").click();
    await page.keyboard.type("echo viewer > viewer.txt");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Control+c");
    await page.setViewportSize({ width: 390, height: 700 });
    await sleep(800);
    expect(existsSync(join(agent.dir, "viewer.txt"))).toBe(false);
    await expectPage(rows(page)).not.toContainText("viewer");
    expect(agent.shellPids()).toHaveLength(1);
  });
});
