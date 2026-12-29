import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { runSeries } from "./series.ts";
import type { BrowserName, SeriesResult } from "./series.ts";

const self = new URL(import.meta.url).pathname;

function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? null;
}

export function summarize(result: SeriesResult) {
  const passed = result.attempts.filter((a) => a.ok).length;
  const failures = result.attempts.filter((a) => !a.ok).map((a) => a.failure);
  const open = result.attempts.flatMap((a) => (a.openMs === null ? [] : [a.openMs]));
  const gather = result.attempts.flatMap((a) =>
    a.gatherMs === null ? [] : [a.gatherMs],
  );
  return {
    browser: result.browser,
    browserVersion: result.browserVersion,
    agentBind: result.agentBind,
    connections: result.attempts.length,
    passed,
    failed: result.attempts.length - passed,
    failures,
    gatherMsMedian: percentile(gather, 0.5),
    gatherMsMax: percentile(gather, 1),
    openMsMedian: percentile(open, 0.5),
    openMsMax: percentile(open, 1),
    agentAddresses: [...new Set(result.attempts.flatMap((a) => a.agentAddresses))],
  };
}

if (process.argv[2] === "series") {
  const [, , , browser, bind, count] = process.argv;
  const result = await runSeries(
    browser as BrowserName,
    bind === "all" ? null : (bind ?? null),
    Number(count),
  );
  process.stdout.write(`RESULT ${JSON.stringify(result)}\n`);
  process.exit(0);
} else if (import.meta.url === `file://${process.argv[1]}`) {
  const count = Number(process.argv[2] ?? 20);
  const summaries: unknown[] = [];
  for (const browser of ["chromium", "webkit"]) {
    for (const bind of ["127.0.0.1", "all"]) {
      const child = spawnSync(
        process.execPath,
        [
          "--disable-warning=ExperimentalWarning",
          self,
          "series",
          browser,
          bind,
          String(count),
        ],
        { encoding: "utf8", timeout: 180000 },
      );
      const line = child.stdout.split("\n").find((l) => l.startsWith("RESULT "));
      if (!line) {
        summaries.push({
          browser,
          agentBind: bind === "all" ? "all interfaces" : bind,
          connections: count,
          passed: 0,
          failed: count,
          failures: [`process exited ${child.status ?? child.signal}`],
        });
      } else summaries.push(summarize(JSON.parse(line.slice(7)) as SeriesResult));
    }
  }
  console.log(JSON.stringify(summaries, null, 2));
  if (process.argv[3]) {
    mkdirSync(new URL("../../../docs/evidence/webrtc-browsers/", import.meta.url), {
      recursive: true,
    });
    writeFileSync(process.argv[3], JSON.stringify(summaries, null, 2) + "\n");
  }
  process.exit(0);
}
