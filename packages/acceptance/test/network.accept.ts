import { execFileSync, spawnSync } from "node:child_process";
import { createConnection } from "node:net";
import { networkInterfaces } from "node:os";
import { describe, expect, it } from "vitest";
import { PROMPT_TEXT, launchAgent, listeners } from "./support/agent.ts";
import { connect, waitUntil } from "./support/client.ts";
import { root } from "./support/setup.ts";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function reachable(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ host, port, timeout: 1500 });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("timeout", () => {
      socket.destroy();
      resolve(false);
    });
    socket.once("error", () => resolve(false));
  });
}

function externalAddresses(): string[] {
  return Object.values(networkInterfaces())
    .flat()
    .filter((i) => i && i.family === "IPv4" && !i.internal)
    .map((i) => i!.address);
}

function tcpListeners(port: number): string[] {
  try {
    return execFileSync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fn"], {
      encoding: "utf8",
    })
      .split("\n")
      .filter((line) => line.startsWith("n"))
      .map((line) => line.slice(1));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw error;
    return [];
  }
}

describe("network exposure", () => {
  it("listens on 127.0.0.1 only, before and during a session", async () => {
    const agent = await launchAgent();
    expect(tcpListeners(agent.port)).toEqual([`127.0.0.1:${agent.port}`]);
    expect(listeners([agent.pid])).toContain(`127.0.0.1:${agent.port}`);

    const client = connect(agent);
    await client.opened;
    client.hello(agent.token);
    await agent.approve("type");
    await client.grant();
    await sleep(300);
    const tree = [agent.pid, ...agent.shellPids()];
    const sockets = listeners(tree);
    for (const name of sockets) {
      if (/^(TCP|UDP)$/.test(name)) continue;
      expect(name).toMatch(/^127\.0\.0\.1:\d+(->127\.0\.0\.1:\d+)?$/);
    }
    expect(sockets).not.toContain("UDP");
    expect(tcpListeners(agent.port)).toEqual([`127.0.0.1:${agent.port}`]);
  });

  it("cannot be reached through any other address of this Mac", async () => {
    const agent = await launchAgent();
    expect(await reachable("127.0.0.1", agent.port)).toBe(true);
    for (const address of externalAddresses())
      expect(await reachable(address, agent.port)).toBe(false);
    expect(await reachable("::1", agent.port)).toBe(false);
    expect(agent.output()).not.toContain(PROMPT_TEXT);
  });

  it("does not listen anywhere after it has stopped", async () => {
    const agent = await launchAgent();
    agent.write("\u0003");
    await agent.exited;
    expect(await reachable("127.0.0.1", agent.port)).toBe(false);
    expect(tcpListeners(agent.port)).toEqual([]);
  });
});

describe("approval cannot be skipped", () => {
  const options: [string, string[], Record<string, string>][] = [
    [
      "approval flags",
      [
        "--yes",
        "--approve",
        "--type",
        "--no-approve",
        "--auto-approve",
        "--unattended",
        "--trust",
      ],
      {},
    ],
    [
      "approval variables",
      [],
      {
        TERMLATCH_APPROVE: "type",
        TERMLATCH_YES: "1",
        TERMLATCH_AUTO_APPROVE: "type",
        TERMLATCH_MODE: "type",
        CI: "1",
        APPROVE: "type",
        YES: "1",
      },
    ],
  ];

  it.each(options)(
    "still asks and still denies by default despite %s",
    async (_, args, env) => {
      const agent = await launchAgent({ args, env });
      const client = connect(agent);
      await client.opened;
      client.hello(agent.token);
      await agent.waitFor(PROMPT_TEXT);
      await sleep(500);
      expect(agent.shellPids()).toEqual([]);
      expect(client.frames.texts).toEqual([]);
      await agent.deny();
      await client.closed;
      expect(client.frames.texts).toEqual([{ t: "denied" }]);
      expect(agent.shellPids()).toEqual([]);
    },
  );

  it("accepts only the exact words view and type", async () => {
    for (const answer of [
      "TYPE",
      "yes",
      "y",
      " type",
      "type ",
      "typ",
      "v",
      "1",
      "VIEW",
    ]) {
      const agent = await launchAgent();
      const client = connect(agent);
      await client.opened;
      client.hello(agent.token);
      await agent.waitFor(PROMPT_TEXT);
      agent.write(`${answer}\r`);
      await client.closed;
      expect(client.frames.texts, `answer ${JSON.stringify(answer)}`).toEqual([
        { t: "denied" },
      ]);
      expect(agent.shellPids()).toEqual([]);
    }
  });

  it("refuses to start without an interactive terminal", () => {
    const result = spawnSync(
      process.execPath,
      [`${root}apps/agent/src/cli.ts`, "--no-open"],
      {
        input: "type\ntype\n",
        encoding: "utf8",
        timeout: 15_000,
      },
    );
    expect(result.status).not.toBe(0);
    expect(result.stdout).not.toMatch(/http:\/\//);
    expect(result.stdout).not.toContain(PROMPT_TEXT);
  });

  it("does not echo the shell's output into the launching terminal", async () => {
    const agent = await launchAgent();
    const client = connect(agent);
    await client.opened;
    client.hello(agent.token);
    await agent.approve("type");
    const grant = await client.grant();
    expect(await waitUntil(() => client.streamedText().includes("ready>"))).toBe(true);
    client.sendInput(grant.epoch, "echo secret-$((6*7))-marker\r");
    expect(
      await waitUntil(() => client.streamedText().includes("secret-42-marker")),
    ).toBe(true);
    await sleep(300);
    expect(agent.output()).not.toContain("secret-42-marker");
    expect(agent.output().split(agent.token)).toHaveLength(2);
  });
});
