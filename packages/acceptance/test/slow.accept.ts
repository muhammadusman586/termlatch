import { describe, expect, it } from "vitest";
import { PROMPT_TEXT, launchAgent } from "./support/agent.ts";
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

  it("stops listening after five minutes and refuses the invitation", async () => {
    const agent = await launchAgent();
    await new Promise((resolve) => setTimeout(resolve, 5 * 60_000 + 5000));
    expect(agent.hasExited()).toBe(true);
    const client = connect(agent);
    expect(await client.opened).toBe(false);
    expect(agent.output()).not.toContain(PROMPT_TEXT);
  }, 400_000);
});
