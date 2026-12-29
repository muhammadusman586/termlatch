import { afterAll, describe, expect, it } from "vitest";
import { cleanup } from "../src/agent.ts";
import { runSeries } from "../src/series.ts";
import type { BrowserName } from "../src/series.ts";
import { observe } from "../src/sockets.ts";

afterAll(() => cleanup());

describe.each<BrowserName>(["chromium", "webkit"])(
  "%s with node-datachannel",
  (browser) => {
    it("connects three times with gathered candidates and moves text and 16 KiB frames both ways", async () => {
      const result = await runSeries(browser, "127.0.0.1", 3);
      expect(result.attempts.map((a) => a.failure)).toEqual([null, null, null]);
      for (const attempt of result.attempts) {
        expect(attempt.offerCandidates).toBeGreaterThan(0);
        expect(attempt.answerCandidates).toBeGreaterThan(0);
        expect(attempt.agentAddresses).toEqual(["127.0.0.1"]);
      }
    }, 60000);

    it("keeps the agent socket on 127.0.0.1 when bound to it", async () => {
      const { added, agentPid } = await observe(browser, "127.0.0.1");
      const agentSockets = added.filter((s) => s.pid === String(agentPid));
      expect(agentSockets.length).toBeGreaterThan(0);
      expect(agentSockets.some((s) => s.proto === "UDP")).toBe(true);
      for (const socket of agentSockets)
        expect(socket.name).toMatch(/^127\.0\.0\.1:\d+$/);
    }, 60000);
  },
);
