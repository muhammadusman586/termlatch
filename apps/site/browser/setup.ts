import { test as base, expect, type Locator, type Page } from "@playwright/test";

export const test = base.extend<{ problems: string[] }>({
  problems: [
    async ({ page, baseURL }, use) => {
      const problems: string[] = [];
      page.on("console", (message) => {
        if (message.type() === "error") problems.push(message.text());
      });
      page.on("pageerror", (error) => problems.push(error.message));
      page.on("request", (request) => {
        const { origin } = new URL(request.url());
        if (origin !== baseURL) problems.push(`Outside request ${request.url()}`);
      });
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

export const mood = (page: Page) => page.locator(".here .mood");

export const show = (page: Page, name: string) =>
  page.locator(name).evaluate((node) => node.scrollIntoView({ behavior: "instant" }));

export const scrolled = (page: Page) => page.evaluate(() => Math.round(scrollY));

export async function middle(place: Locator): Promise<{ x: number; y: number }> {
  const box = (await place.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

export async function drag(
  page: Page,
  handle: string,
  to: { x: number; y: number },
): Promise<void> {
  const from = await middle(page.locator(handle));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
}

export const seated = (page: Page, handle: string, port: string) =>
  expect
    .poll(async () => {
      const plug = await middle(page.locator(handle));
      const seat = await middle(page.locator(port));
      return Math.abs(plug.x - seat.x);
    })
    .toBeLessThan(2);
