import { test as base, expect, type Page } from "@playwright/test";
import { FakeAgent, invite } from "./fake-agent.js";

type Fixtures = { agent: FakeAgent; origin: string; problems: string[] };

export const test = base.extend<Fixtures>({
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

export const rows = (page: Page) => page.locator(".xterm-rows");
export const status = (page: Page) => page.getByRole("status");
export const scene = (page: Page) => page.locator("html");

export async function join(page: Page, agent: FakeAgent, origin: string): Promise<void> {
  await page.goto(`${origin}#${invite}`);
  await expect(scene(page)).toHaveAttribute("data-scene", "waiting");
  await expect.poll(() => agent.of("hello").length).toBe(1);
}

export const paste = (page: Page, text: string) =>
  page.evaluate((value) => {
    const data = new DataTransfer();
    data.setData("text/plain", value);
    const event = new ClipboardEvent("paste", { clipboardData: data, bubbles: true });
    if (!event.clipboardData?.getData("text/plain")) {
      Object.defineProperty(event, "clipboardData", { value: data });
    }
    document.querySelector(".xterm-helper-textarea")!.dispatchEvent(event);
  }, text);
