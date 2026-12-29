import {
  chromium,
  firefox,
  webkit,
  type Browser,
  type BrowserType,
  type Page,
} from "@playwright/test";
import { afterAll, beforeAll, onTestFinished } from "vitest";

export { expect as expectPage } from "@playwright/test";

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

export const title = (page: Page) => page.locator("#title");
export const detail = (page: Page) => page.locator("#detail");
export const rows = (page: Page) => page.locator(".xterm-rows");
