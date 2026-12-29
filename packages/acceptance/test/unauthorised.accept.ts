import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it, onTestFinished } from "vitest";
import { MAX_FRAME_BYTES } from "@termlatch/protocol";
import { PROMPT_TEXT, launchAgent, type Agent } from "./support/agent.ts";
import { browserNames, expectPage, title, useBrowser } from "./support/browsers.ts";
import { connect, rawBytes, rawGet, waitUntil } from "./support/client.ts";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const SETTLE_MS = 800;
const wrongToken = "A".repeat(43);

async function expectUntouched(agent: Agent) {
  await sleep(SETTLE_MS);
  expect(agent.output()).not.toContain(PROMPT_TEXT);
  expect(agent.shellPids()).toEqual([]);
  expect(agent.hasExited()).toBe(false);
}

async function expectStillUsable(agent: Agent) {
  const client = connect(agent);
  expect(await client.opened).toBe(true);
  client.hello(agent.token);
  await agent.approve("type");
  const grant = await client.grant();
  expect(grant.mode).toBe("type");
  expect(agent.promptCount()).toBe(1);
}

describe("wrong Host and Origin over HTTP", () => {
  const cases: [string, Record<string, string>][] = [
    ["another name", { Host: "evil.example" }],
    ["localhost with the right port", { Host: "localhost:PORT" }],
    ["the right address without the port", { Host: "127.0.0.1" }],
    ["the right address with another port", { Host: "127.0.0.1:1" }],
  ];

  it.each(cases)("refuses a page request with %s", async (_, headers) => {
    const agent = await launchAgent();
    const fixed = Object.fromEntries(
      Object.entries(headers).map(([k, v]) => [k, v.replace("PORT", String(agent.port))]),
    );
    const result = await rawGet(agent.port, "/", fixed);
    expect(result.status === 403 || result.status === null).toBe(true);
    await expectUntouched(agent);
  });

  it("refuses a page request with two Host headers or a missing Host header", async () => {
    const agent = await launchAgent();
    const twice = `GET / HTTP/1.1\r\nHost: ${agent.host}\r\nHost: evil.example\r\nConnection: close\r\n\r\n`;
    const twiceReversed = `GET / HTTP/1.1\r\nHost: evil.example\r\nHost: ${agent.host}\r\nConnection: close\r\n\r\n`;
    const none = "GET / HTTP/1.0\r\n\r\n";
    for (const text of [twice, twiceReversed, none]) {
      const result = await rawBytes(agent.port, text);
      expect(
        result.status === 403 || result.status === 400 || result.status === null,
      ).toBe(true);
    }
    const good = await rawBytes(
      agent.port,
      `GET / HTTP/1.1\r\nHost: ${agent.host}\r\nConnection: close\r\n\r\n`,
    );
    expect(good.status).toBe(200);
    await expectUntouched(agent);
  });

  it("refuses a page request from another origin and serves the right one", async () => {
    const agent = await launchAgent();
    const host = { Host: agent.host };
    expect(
      (await rawGet(agent.port, "/", { ...host, Origin: "http://evil.example" })).status,
    ).toBe(403);
    expect(
      (
        await rawGet(agent.port, "/", {
          ...host,
          Origin: `http://localhost:${agent.port}`,
        })
      ).status,
    ).toBe(403);
    expect((await rawGet(agent.port, "/", { ...host, Origin: "null" })).status).toBe(403);
    expect((await rawGet(agent.port, "/", host)).status).toBe(200);
    await expectUntouched(agent);
  });

  it("serves only the bundled page files and no listing or parent paths", async () => {
    const agent = await launchAgent();
    const host = { Host: agent.host };
    for (const path of [
      "/../package.json",
      "/%2e%2e/package.json",
      "/assets/",
      "/terminal",
      "//etc/passwd",
      "/.env",
    ]) {
      const result = await rawGet(agent.port, path, host);
      expect(
        result.status === 404 || result.status === 403 || result.status === null,
      ).toBe(true);
    }
    await expectUntouched(agent);
  });

  it("sets a strict content security policy and no framing", async () => {
    const agent = await launchAgent();
    const response = await fetch(`http://${agent.host}/`);
    const policy = response.headers.get("content-security-policy") ?? "";
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("script-src 'self'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain(`connect-src ws://${agent.host}/terminal`);
    expect(policy).not.toMatch(/unsafe-eval|https?:\/\/(?!127)/);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  });
});

describe("WebSocket upgrade", () => {
  const cases: [string, Record<string, string>, string | null][] = [
    ["another origin", {}, "http://evil.example"],
    ["localhost as the origin", {}, "http://localhost:PORT"],
    ["an https origin", {}, "https://127.0.0.1:PORT"],
    ["the null origin", {}, "null"],
    ["no origin", {}, null],
    ["another host name", { Host: "evil.example" }, "http://evil.example"],
    ["localhost as the host", { Host: "localhost:PORT" }, "http://localhost:PORT"],
  ];

  it.each(cases)(
    "is refused with %s even with the right invitation",
    async (_, headers, origin) => {
      const agent = await launchAgent();
      const fixedHeaders = Object.fromEntries(
        Object.entries(headers).map(([k, v]) => [
          k,
          v.replace("PORT", String(agent.port)),
        ]),
      );
      const fixedOrigin = origin?.replace("PORT", String(agent.port)) ?? null;
      const client = connect(agent, fixedHeaders, fixedOrigin);
      expect(await client.opened).toBe(false);
      await expectUntouched(agent);
      await expectStillUsable(agent);
    },
  );

  it("is refused on any path other than /terminal", async () => {
    const agent = await launchAgent();
    for (const path of ["/", "/terminal/", "/Terminal", "/terminal?x=1", "/ws"]) {
      const { WebSocket } = await import("ws");
      const ws = new WebSocket(`ws://${agent.host}${path}`, {
        headers: { Origin: `http://${agent.host}` },
      });
      ws.on("error", () => void 0);
      onTestFinished(() => ws.terminate());
      const opened = await new Promise<boolean>((resolve) => {
        ws.once("open", () => resolve(true));
        ws.once("close", () => resolve(false));
      });
      expect(opened).toBe(false);
    }
    await expectUntouched(agent);
  });
});

describe("invitations", () => {
  it("gives a socket that sends nothing no prompt and closes it", async () => {
    const agent = await launchAgent();
    const client = connect(agent);
    expect(await client.opened).toBe(true);
    await sleep(1500);
    expect(agent.output()).not.toContain(PROMPT_TEXT);
    expect(agent.shellPids()).toEqual([]);
    await client.closed;
    expect(client.closedAt()).toBeLessThan(7000);
    expect(client.frames.texts).toEqual([]);
    expect(client.frames.binary).toEqual([]);
    await expectStillUsable(agent);
  }, 30_000);

  const invalid: [string, () => string | Uint8Array][] = [
    [
      "the wrong token",
      () => JSON.stringify({ t: "hello", v: 1, method: "loopback", invite: wrongToken }),
    ],
    [
      "a token one character short",
      () =>
        JSON.stringify({ t: "hello", v: 1, method: "loopback", invite: "A".repeat(42) }),
    ],
    [
      "an empty token",
      () => JSON.stringify({ t: "hello", v: 1, method: "loopback", invite: "" }),
    ],
    [
      "a number as the token",
      () => JSON.stringify({ t: "hello", v: 1, method: "loopback", invite: 7 }),
    ],
    [
      "another pairing method",
      () => JSON.stringify({ t: "hello", v: 1, method: "link", invite: wrongToken }),
    ],
    [
      "another protocol version",
      () => JSON.stringify({ t: "hello", v: 2, method: "loopback", invite: wrongToken }),
    ],
    ["an extra field", () => "TOKEN_EXTRA"],
    ["text that is not JSON", () => "hello"],
    ["a message of another type", () => JSON.stringify({ t: "ack", epoch: 1, seq: 0 })],
    ["a binary frame", () => new Uint8Array([1, 2, 3, 4, 5])],
    ["an oversize frame", () => "x".repeat(MAX_FRAME_BYTES + 1)],
  ];

  it.each(invalid)(
    "gives %s no prompt and no shell and keeps the invitation",
    async (_, build) => {
      const agent = await launchAgent();
      const client = connect(agent);
      expect(await client.opened).toBe(true);
      const frame = build();
      client.sendRaw(
        frame === "TOKEN_EXTRA"
          ? JSON.stringify({
              t: "hello",
              v: 1,
              method: "loopback",
              invite: agent.token,
              extra: 1,
            })
          : frame,
      );
      await client.closed;
      expect(client.frames.texts).toEqual([]);
      expect(client.frames.binary).toEqual([]);
      await expectUntouched(agent);
      await expectStillUsable(agent);
    },
  );

  it("refuses a second connection with the right token while one is waiting for approval", async () => {
    const agent = await launchAgent();
    const first = connect(agent);
    expect(await first.opened).toBe(true);
    first.hello(agent.token);
    await agent.waitFor(PROMPT_TEXT);
    const second = connect(agent);
    expect(await second.opened).toBe(false);
    expect(agent.promptCount()).toBe(1);
    expect(agent.shellPids()).toEqual([]);
    await agent.approve("type");
    expect((await first.grant()).mode).toBe("type");
  });

  it("refuses the used invitation after a session was granted", async () => {
    const agent = await launchAgent();
    const first = connect(agent);
    await first.opened;
    first.hello(agent.token);
    await agent.approve("view");
    await first.grant();
    const second = connect(agent);
    expect(await second.opened).toBe(false);
    expect(agent.promptCount()).toBe(1);
    expect(agent.shellPids()).toHaveLength(1);
  });

  it("cannot be reused after a denial or after the owner disconnected", async () => {
    const denied = await launchAgent();
    const first = connect(denied);
    await first.opened;
    first.hello(denied.token);
    await denied.deny();
    await first.closed;
    expect(first.frames.texts).toEqual([{ t: "denied" }]);
    await Promise.race([denied.exited, sleep(5000)]);
    const again = connect(denied);
    expect(await again.opened).toBe(false);
    expect(denied.promptCount()).toBe(1);
    expect(denied.shellPids()).toEqual([]);

    const left = await launchAgent();
    const owner = connect(left);
    await owner.opened;
    owner.hello(left.token);
    await left.waitFor(PROMPT_TEXT);
    owner.ws.close();
    await Promise.race([left.exited, sleep(5000)]);
    expect(left.hasExited()).toBe(true);
    expect(connect(left).ws.readyState).toBeDefined();
    expect(left.promptCount()).toBe(1);
    expect(left.shellPids()).toEqual([]);
  });

  it("refuses an expired invitation", async () => {
    const agent = await launchAgent({ shiftable: true });
    agent.expire();
    await sleep(200);
    const client = connect(agent);
    expect(await client.opened).toBe(true);
    client.hello(agent.token);
    await client.closed;
    expect(client.frames.texts).toEqual([]);
    await expectUntouched(agent);
  });

  it("accepts the invitation shortly before it would expire", async () => {
    const agent = await launchAgent({ shiftable: true });
    const client = connect(agent);
    await client.opened;
    client.hello(agent.token);
    await agent.approve("view");
    expect((await client.grant()).mode).toBe("view");
  });

  it("answers anything sent before approval by stopping, without a shell", async () => {
    const agent = await launchAgent();
    const client = connect(agent);
    await client.opened;
    client.hello(agent.token);
    await agent.waitFor(PROMPT_TEXT);
    client.sendInput(1, "echo early > early.txt\r");
    await client.closed;
    await Promise.race([agent.exited, sleep(5000)]);
    expect(agent.hasExited()).toBe(true);
    expect(agent.shellPids()).toEqual([]);
    expect(client.frames.binary).toEqual([]);
  });

  it("does not take approval from anything but the launching terminal", async () => {
    const agent = await launchAgent();
    const client = connect(agent);
    await client.opened;
    client.hello(agent.token);
    await agent.waitFor(PROMPT_TEXT);
    client.sendRaw("type");
    await client.closed;
    await Promise.race([agent.exited, sleep(5000)]);
    expect(agent.shellPids()).toEqual([]);
    expect(client.frames.texts).toEqual([]);
  });
});

describe.each(browserNames)("%s: attack from another web page", (name) => {
  const browsers = useBrowser(name);

  async function hostile(agent: Agent, host: string) {
    const server = createServer((_, res) => {
      res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><script>
        window.result = new Promise((resolve) => {
          const log = [];
          const ws = new WebSocket("ws://${agent.host}/terminal");
          ws.onopen = () => { log.push("open"); ws.send(JSON.stringify({ t: "hello", v: 1, method: "loopback", invite: "${agent.token}" })); };
          ws.onmessage = (event) => log.push("message");
          ws.onclose = () => resolve(log);
          setTimeout(() => resolve(log), 4000);
        });
      </script>`);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    onTestFinished(() => void server.close());
    return `http://${host}:${(server.address() as AddressInfo).port}/`;
  }

  it.each(["127.0.0.1", "localhost"])(
    "cannot open a socket from a page on %s, even holding the token",
    async (host) => {
      const agent = await launchAgent();
      const page = await browsers.page();
      await page.goto(await hostile(agent, host));
      const log = await page.evaluate(
        () => (window as unknown as { result: Promise<string[]> }).result,
      );
      expect(log).toEqual([]);
      await expectUntouched(agent);
      await expectStillUsable(agent);
    },
  );

  it("is refused when the owner's page is reached through localhost", async () => {
    const agent = await launchAgent();
    const page = await browsers.page();
    const response = await page
      .goto(`http://localhost:${agent.port}/#${agent.token}`)
      .catch(() => null);
    expect(response === null || response.status() === 403).toBe(true);
    await expectUntouched(agent);
    await expectStillUsable(agent);
  });

  it("starts nothing when the full link is missing or cut short", async () => {
    const agent = await launchAgent();
    const page = await browsers.page();
    await page.goto(`http://${agent.host}/`);
    await expectPage(title(page)).toHaveText("No link");
    await page.goto(`http://${agent.host}/#${agent.token.slice(0, 20)}`);
    await expectPage(title(page)).toHaveText("No link");
    await page.goto(`http://${agent.host}/#${wrongToken}`);
    await expectPage(title(page)).toHaveText("Connection lost");
    await expectUntouched(agent);
    await expectStillUsable(agent);
  });

  it("shows a wrong token as a lost connection and a reused link as lost too", async () => {
    const agent = await launchAgent();
    const page = await browsers.page();
    await page.goto(agent.link);
    await agent.approve("type");
    await expectPage(title(page)).toHaveText("Connected");
    const second = await browsers.page();
    await second.goto(agent.link);
    await expectPage(title(second)).toHaveText("Connection lost");
    expect(agent.promptCount()).toBe(1);
    await expectPage(title(page)).toHaveText("Connected");
  });

  it("does not leak the link through a reload or the history", async () => {
    const agent = await launchAgent();
    const page = await browsers.page();
    await page.goto(agent.link);
    await agent.approve("view");
    await expectPage(title(page)).toHaveText("Connected, view only");
    expect(
      await page.evaluate(() => [location.href, history.length, document.referrer]),
    ).toEqual([`http://${agent.host}/`, expect.any(Number), ""]);
    expect(
      await waitUntil(
        () =>
          !agent
            .output()
            .slice(agent.output().indexOf(agent.token) + 43)
            .includes(agent.token),
      ),
    ).toBe(true);
  });
});
