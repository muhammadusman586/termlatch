import {
  chromium,
  expect,
  firefox,
  webkit,
  type Browser,
  type BrowserType,
  type Page,
} from "@playwright/test";
import { afterAll, beforeAll, onTestFinished } from "vitest";

export const expectPage = expect.configure({ timeout: 15_000 });

export const browserNames = ["chromium", "webkit", "firefox"] as const;
export type BrowserName = (typeof browserNames)[number];

const types: Record<BrowserName, BrowserType> = { chromium, webkit, firefox };

export function useBrowser(name: BrowserName) {
  let browser: Browser;
  beforeAll(async () => {
    browser = await types[name].launch();
  });
  afterAll(async () => {
    await browser.close();
  });
  return {
    async page(viewport = { width: 1280, height: 800 }): Promise<Page> {
      const context = await browser.newContext({ viewport });
      const page = await context.newPage();
      onTestFinished(() => context.close());
      return page;
    },
  };
}

export type Scene =
  | "connecting"
  | "waiting"
  | "denied"
  | "refused"
  | "missing"
  | "typing"
  | "holding"
  | "looking"
  | "ended"
  | "left"
  | "lost";

export const expectScene = (page: Page, scene: Scene, timeout = 15_000) =>
  expect(page.locator("html")).toHaveAttribute("data-scene", scene, { timeout });
export const panel = (page: Page) => page.locator("#panel-text");
export const rows = (page: Page) => page.locator(".xterm-rows");
