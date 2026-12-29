import { chromium, webkit } from "playwright-core";
import type { Browser, Page } from "playwright-core";
import { cleanup } from "./agent.ts";
import { FRAME_COUNT } from "./frames.ts";
import { startServer } from "./server.ts";

export interface PageResult {
  gathered: boolean;
  gatherMs: number | null;
  offerCandidates: string[];
  answerCandidates: string[];
  opened: boolean;
  openMs: number | null;
  textReceived: boolean;
  framesReceived: number;
  framesInOrder: boolean;
  framesIntact: boolean;
  framesSent: number;
  error: string | null;
}

export function runPage(page: Page, holdMs: number): Promise<PageResult> {
  return page.evaluate(
    (hold) =>
      (
        window as unknown as { runCheck(t: number, h: number): Promise<PageResult> }
      ).runCheck(10000, hold),
    holdMs,
  );
}

export type BrowserName = "chromium" | "webkit";

export interface Attempt {
  ok: boolean;
  failure: string | null;
  gatherMs: number | null;
  openMs: number | null;
  offerCandidates: number;
  answerCandidates: number;
  agentAddresses: string[];
}

export interface SeriesResult {
  browser: BrowserName;
  browserVersion: string;
  agentBind: string;
  attempts: Attempt[];
}

const candidateAddress = (line: string) => line.split(" ")[4] ?? "";

export async function runSeries(
  browserName: BrowserName,
  bindAddress: string | null,
  count: number,
): Promise<SeriesResult> {
  const server = await startServer(bindAddress);
  const browser: Browser = await (browserName === "webkit" ? webkit : chromium).launch();
  const attempts: Attempt[] = [];
  for (let i = 0; i < count; i++) {
    const context = await browser.newContext();
    const page = await context.newPage();
    const agentsBefore = server.agents.length;
    let attempt: Attempt;
    try {
      await page.goto(`http://127.0.0.1:${server.port}/`);
      const result = await runPage(page, 200);
      const agent = server.agents[agentsBefore];
      const outcome = agent?.outcome;
      const problems: string[] = [];
      if (result.error) problems.push(`browser: ${result.error}`);
      if (!result.gathered) problems.push("browser candidates not gathered");
      if (!result.opened) problems.push("channel never opened");
      if (!result.textReceived) problems.push("browser got no fixed text");
      if (result.framesReceived !== FRAME_COUNT)
        problems.push(`browser got ${result.framesReceived} frames`);
      if (!result.framesInOrder) problems.push("browser frames out of order");
      if (!result.framesIntact) problems.push("browser frames corrupted");
      if (!agent || !outcome) problems.push("agent never created");
      else {
        if (!outcome.textReceived) problems.push("agent got no fixed text");
        if (outcome.framesReceived !== FRAME_COUNT)
          problems.push(`agent got ${outcome.framesReceived} frames`);
        if (!outcome.framesInOrder) problems.push("agent frames out of order");
        if (!outcome.framesIntact) problems.push("agent frames corrupted");
        if (outcome.error) problems.push(`agent: ${outcome.error}`);
      }
      attempt = {
        ok: problems.length === 0,
        failure: problems.length ? problems.join("; ") : null,
        gatherMs: result.gatherMs,
        openMs: result.openMs,
        offerCandidates: result.offerCandidates.length,
        answerCandidates: result.answerCandidates.length,
        agentAddresses: result.answerCandidates.map(candidateAddress),
      };
    } catch (error) {
      attempt = {
        ok: false,
        failure: `harness: ${String((error as Error).message).split("\n")[0]}`,
        gatherMs: null,
        openMs: null,
        offerCandidates: 0,
        answerCandidates: 0,
        agentAddresses: [],
      };
    }
    attempts.push(attempt);
    await context.close();
  }
  const browserVersion = browser.version();
  await browser.close();
  await server.close();
  cleanup();
  return {
    browser: browserName,
    browserVersion,
    agentBind: bindAddress ?? "all interfaces",
    attempts,
  };
}
