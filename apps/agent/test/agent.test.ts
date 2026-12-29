import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { get } from "node:http";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import {
  encodeInput,
  MAX_FRAME_BYTES,
  parseAgentMessage,
  PROTOCOL_VERSION,
  resumeProof,
  type AgentMessage,
} from "@termlatch/protocol";
import { spawn } from "node-pty";
import { WebSocket } from "ws";
import { expect, it, onTestFinished, vi } from "vitest";
import { ensureHelper } from "../src/shell.ts";

async function until(condition: () => boolean) {
  await vi.waitFor(() => expect(condition()).toBe(true), { interval: 10, timeout: 3000 });
}

async function launch(shell = process.platform === "darwin" ? "/bin/zsh" : "/bin/bash") {
  ensureHelper();
  const dir = mkdtempSync(join(tmpdir(), "termlatch-agent-"));
  const dist = join(dir, "dist");
  mkdirSync(join(dist, "assets"), { recursive: true });
  writeFileSync(join(dist, "index.html"), '<script src="/assets/app.js"></script>');
  writeFileSync(join(dist, "assets/app.js"), "void 0");
  writeFileSync(join(dir, "private.js"), "unavailable");
  symlinkSync(join(dir, "private.js"), join(dist, "leak.js"));
  writeFileSync(
    join(dir, ".zshrc"),
    'print -r -- $$ > started\nunsetopt zle\nPS1="ready>"\n',
  );
  writeFileSync(
    join(dir, ".bashrc"),
    'echo $$ > started\nset +o emacs\nset +o vi\nPS1="ready>"\n',
  );
  const cli = new URL("../src/cli.ts", import.meta.url);
  const entry = `import {runAgent} from ${JSON.stringify(cli.href)};
    await runAgent("dist",async link=>process.stdout.write(link.length>43?"opened":"failed"))`;
  const terminal = spawn(process.execPath, ["--input-type=module", "-e", entry], {
    cwd: dir,
    env: {
      HOME: dir,
      ZDOTDIR: dir,
      SHELL: shell,
      PATH: "/bin:/usr/bin",
      LANG: "en_US.UTF-8",
    },
    cols: 160,
    rows: 30,
  });
  let display = "";
  let exited = false;
  terminal.onData((data) => {
    display += data;
  });
  terminal.onExit(() => {
    exited = true;
  });
  const clients: WebSocket[] = [];
  onTestFinished(() => {
    for (const client of clients) client.terminate();
    if (!exited) terminal.kill("SIGKILL");
    rmSync(dir, { recursive: true, force: true });
  });
  await until(() => display.includes("opened"));
  const match = display.match(/http:\/\/127\.0\.0\.1:\d+\/#[-_a-zA-Z0-9]{43}\r?\n/);
  if (!match) throw Error("Missing local invitation");
  const { origin, host, hash } = new URL(match[0].trim());
  const hello = {
    t: "hello",
    v: PROTOCOL_VERSION,
    method: "loopback",
    invite: hash.slice(1),
  };
  function connect(
    headers: Record<string, string> = { Origin: origin },
    path = "/terminal",
  ) {
    const client = new WebSocket(`ws://${host}${path}`, { headers });
    clients.push(client);
    const messages: AgentMessage[] = [];
    const chunks: Buffer[] = [];
    let opened = false;
    let invalid = false;
    let seq = 0;
    client.on("open", () => {
      opened = true;
    });
    client.on("error", () => {});
    client.on("message", (raw, binary) => {
      if (!Buffer.isBuffer(raw) || raw.length > MAX_FRAME_BYTES) {
        invalid = true;
        return;
      }
      if (binary) {
        if (messages[0]?.t !== "grant") invalid = true;
        seq++;
        chunks.push(raw);
      } else {
        const message = parseAgentMessage(raw.toString());
        if (!message) {
          invalid = true;
          return;
        }
        if (message.t === "size") seq++;
        messages.push(message);
      }
    });
    return {
      client,
      messages,
      chunks,
      open: () => until(() => opened),
      closed: () => until(() => client.readyState === WebSocket.CLOSED),
      opened: () => opened,
      valid: () => !invalid,
      output: () => Buffer.concat(chunks),
      seq: () => seq,
      send: (msg: object) => client.send(JSON.stringify(msg)),
    };
  }
  const prompted = () => display.includes("default deny");
  const started = () => existsSync(join(dir, "started"));
  async function request() {
    const peer = connect();
    await peer.open();
    peer.send(hello);
    await until(prompted);
    expect(started()).toBe(false);
    expect(peer.messages.length + peer.chunks.length).toBe(0);
    return peer;
  }
  async function grant(mode: "type" | "view") {
    const peer = await request();
    terminal.write(mode + "\r");
    await until(() => peer.output().includes("ready>"));
    const first = peer.messages[0];
    if (first?.t !== "grant") throw Error("Missing grant");
    expect(first).toMatchObject({ mode, seq: 0, cols: 80, rows: 24 });
    expect(started()).toBe(true);
    const epoch = first.epoch;
    const input = (data: string) =>
      peer.client.send(encodeInput(epoch, Buffer.from(data)));
    const ack = () => peer.send({ t: "ack", epoch, seq: peer.seq() });
    return { ...peer, epoch, input, ack };
  }
  return {
    terminal,
    host,
    origin,
    hello,
    connect,
    request,
    grant,
    prompted,
    started,
    file: (name: string) => join(dir, name),
    shellPid: () => Number(readFileSync(join(dir, "started"), "utf8")),
    exited: () => until(() => exited),
    displayed: (s: string) => display.includes(s),
  };
}

function read(origin: string, path: string, headers: Record<string, string> = {}) {
  return new Promise<{
    status: number | undefined;
    body: string;
    csp: string | undefined;
  }>((resolve, reject) => {
    get(origin + path, { headers }, (res) => {
      let body = "";
      res.on("data", (chunk) => {
        body += chunk;
      });
      res.on("end", () =>
        resolve({
          status: res.statusCode,
          body,
          csp: res.headersDistinct["content-security-policy"]?.[0],
        }),
      );
    }).on("error", reject);
  });
}

it("does not print an invitation to redirected output", () => {
  const cli = new URL("../src/cli.ts", import.meta.url);
  const result = spawnSync(process.execPath, [fileURLToPath(cli), "--no-open"], {
    encoding: "utf8",
    timeout: 3000,
  });
  expect(result.status).toBe(1);
  expect(result.stdout.length).toBe(0);
  expect(result.stderr.includes("interactive terminal")).toBe(true);
});

it("serves only the bundled assets with a local CSP and checks HTTP and upgrade headers", async () => {
  const a = await launch();
  if (process.platform === "darwin") {
    const listeners = execFileSync(
      "/usr/sbin/lsof",
      ["-nP", "-iTCP:" + a.host.split(":")[1], "-sTCP:LISTEN", "-Fn"],
      { encoding: "utf8" },
    );
    expect(listeners.split("\n").filter((line) => line.startsWith("n"))).toEqual([
      "n" + a.host,
    ]);
  }
  const page = await read(a.origin, "/");
  expect(page.status).toBe(200);
  expect(page.body).toContain("/assets/app.js");
  expect(page.csp).toContain("default-src 'none'");
  expect(page.csp).toContain("script-src 'self';");
  expect(page.csp).toContain("frame-ancestors 'none'");
  expect(page.csp).toContain(`connect-src ws://${a.host}/terminal`);
  expect((await read(a.origin, "/assets/app.js")).body).toBe("void 0");
  for (const path of ["/leak.js", "/private.js", "/%2e%2e%2fprivate.js"])
    expect((await read(a.origin, path)).status).toBe(404);
  expect((await read(a.origin, "/", { Host: "localhost" })).status).toBe(403);
  expect((await read(a.origin, "/", { Origin: "null" })).status).toBe(403);
  for (const peer of [
    a.connect({}),
    a.connect({ Origin: a.origin + "/" }),
    a.connect({ Origin: a.origin, Host: "localhost" }),
    a.connect(undefined, "/terminal?bad"),
  ]) {
    await peer.closed();
    expect(peer.opened()).toBe(false);
  }
  a.terminal.write("\x03");
  await a.exited();
});

it("refuses invalid first frames without prompting, consumes a valid hello once and denies Enter", async () => {
  const a = await launch();
  for (const frame of [
    "{",
    JSON.stringify({ ...a.hello, invite: "a".repeat(43) }),
    JSON.stringify({ ...a.hello, method: "none" }),
    JSON.stringify({ ...a.hello, extra: 1 }),
    JSON.stringify({ t: "ack", epoch: 1, seq: 0 }),
    encodeInput(1, Buffer.of(3)),
    Buffer.alloc(MAX_FRAME_BYTES + 1),
  ]) {
    const peer = a.connect();
    await peer.open();
    peer.client.send(frame);
    await peer.closed();
    expect(peer.messages.length + peer.chunks.length).toBe(0);
  }
  expect(a.prompted()).toBe(false);
  expect(a.started()).toBe(false);
  const spare = a.connect();
  await spare.open();
  const owner = await a.request();
  await spare.closed();
  const replay = a.connect();
  await replay.closed();
  expect(replay.opened()).toBe(false);
  a.terminal.write("\r");
  await owner.closed();
  expect(owner.messages).toEqual([{ t: "denied" }]);
  await a.exited();
  expect(a.started()).toBe(false);
});

it("rejects input while the owner is deciding", async () => {
  const a = await launch();
  const peer = await a.request();
  peer.client.send(encodeInput(1, Buffer.of(3)));
  await peer.closed();
  await a.exited();
  expect(a.started()).toBe(false);
});

it("allows a viewer to receive output and revokes the connection on local Ctrl+C", async () => {
  const a = await launch();
  const peer = await a.grant("view");
  peer.input("exit\r");
  peer.send({ t: "resize", epoch: peer.epoch, cols: 100, rows: 30 });
  peer.ack();
  a.terminal.write("\x03");
  await peer.closed();
  await a.exited();
  expect(peer.messages.map((m) => m.t)).toEqual(["grant"]);
  await expect(read(a.origin, "/")).rejects.toThrow();
});

it("ends the shell and stops listening on browser disconnect", async () => {
  const a = await launch("/bin/bash");
  const peer = await a.grant("type");
  const pid = a.shellPid();
  expect(pid).toBeGreaterThan(1);
  process.kill(pid, 0);
  peer.client.terminate();
  await a.exited();
  expect(() => process.kill(pid, 0)).toThrow();
  await expect(read(a.origin, "/")).rejects.toThrow();
});

it("runs an interactive shell, resizes, interrupts and drains large raw output after acks", async () => {
  const a = await launch();
  const peer = await a.grant("type");
  peer.send({ t: "resize", epoch: peer.epoch, cols: 110, rows: 37 });
  await until(() => peer.messages[1]?.t === "size");
  expect(peer.messages[1]).toEqual({ t: "size", cols: 110, rows: 37 });
  peer.input("stty size; printf 'héllo🌍\\377\\000'; sleep 10\r");
  const marker = Buffer.concat([Buffer.from("héllo🌍"), Buffer.of(255, 0)]);
  await until(() => peer.output().includes(marker));
  expect(peer.output().includes("37 110")).toBe(true);
  peer.input("\x03");
  await until(() => peer.output().lastIndexOf("ready>") > peer.output().indexOf(marker));
  peer.input("head -c 1048576 /dev/zero; printf 'done\\n'\r");
  await until(() => peer.output().length >= 256 * 1024);
  expect(peer.output().length).toBeLessThan(512 * 1024);
  peer.client.on("message", () => peer.ack());
  peer.ack();
  await until(() => peer.output().includes("done\r\n"));
  expect(peer.output().includes(Buffer.alloc(1048576))).toBe(true);
  expect(a.displayed("héllo")).toBe(false);
  peer.input("exit 7\r");
  await peer.closed();
  await a.exited();
  expect(peer.valid()).toBe(true);
  expect(peer.messages.at(-1)).toEqual({ t: "exit", code: 7 });
});

for (const shell of ["/bin/zsh", "/bin/bash"].filter((s) => existsSync(s))) {
  it.each(["disconnect", "lost", "interrupt", "SIGTERM", "SIGHUP"] as const)(
    shell + " hangs up ordinary and stopped jobs on %s",
    async (cause) => {
      const a = await launch(shell);
      const peer = await a.grant("type");
      const jobs: number[] = [];
      onTestFinished(() => {
        for (const pid of jobs) {
          try {
            process.kill(pid, "SIGKILL");
          } catch {
            continue;
          }
        }
      });
      peer.input("sleep 300 & echo $! > running\r");
      peer.input("sh -c 'echo $$ > suspended; kill -STOP $$; exec sleep 300' &\r");
      peer.input(
        "nohup sh -c 'echo $$ > detached; exec sleep 300' </dev/null >/dev/null 2>&1 &\r",
      );
      peer.input(
        "sleep 300 </dev/null >/dev/null 2>&1 & echo $! > disowned; disown %4\r",
      );
      for (const file of ["running", "suspended", "detached", "disowned"]) {
        const pid = () => Number(readFileSync(a.file(file), "utf8"));
        await until(() => existsSync(a.file(file)) && pid() > 1);
        jobs.push(pid());
      }
      for (const pid of jobs) process.kill(pid, 0);
      if (cause === "disconnect") peer.client.close();
      else if (cause === "lost") peer.client.terminate();
      else if (cause === "interrupt") a.terminal.write("\x03");
      else process.kill(a.terminal.pid, cause);
      await peer.closed();
      await a.exited();
      for (const pid of jobs.slice(0, 2)) {
        await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), {
          timeout: 800,
        });
      }
      for (const pid of jobs.slice(2)) process.kill(pid, 0);
    },
  );

  it(shell + " disconnects before killing a shell that ignores hangup", async () => {
    const a = await launch(shell);
    const peer = await a.grant("type");
    peer.input("trap '' HUP; touch ignores\r");
    await until(() => existsSync(a.file("ignores")));
    const pid = a.shellPid();
    a.terminal.write("\x03");
    await peer.closed();
    process.kill(pid, 0);
    await a.exited();
    expect(() => process.kill(pid, 0)).toThrow();
  });
}

it.each(["view", "type"] as const)(
  "rotates proof-bound %s access over loopback and refuses a copied ticket",
  async (mode) => {
    const a = await launch("/bin/bash");
    const key = () =>
      crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
        "sign",
        "verify",
      ]);
    const keys = await key();
    const resumeKey = Buffer.from(
      await crypto.subtle.exportKey("raw", keys.publicKey),
    ).toString("base64url");
    const peer = a.connect();
    await peer.open();
    peer.send({ ...a.hello, resumeKey });
    await until(a.prompted);
    expect(peer.messages.length).toBe(0);
    a.terminal.write(mode + "\r");
    await until(() => peer.output().includes("ready>"));
    const pid = a.shellPid();
    const ticket = peer.messages.find((m) => m.t === "ticket")!.ticket;
    const last = peer.seq();
    peer.send({ t: "ack", epoch: 1, seq: last });
    peer.client.close();
    await peer.closed();

    async function request(token: string, seq: number | null) {
      const client = a.connect();
      await client.open();
      client.send({ t: "resume", v: 1, ticket: token, seq });
      return client;
    }
    async function prove(
      client: ReturnType<typeof a.connect>,
      token: string,
      seq: number | null,
      privateKey: typeof keys.privateKey,
    ) {
      await until(() => client.messages[0]?.t === "challenge");
      const challenge = client.messages.find((m) => m.t === "challenge")!;
      const signed = await crypto.subtle.sign(
        { name: "ECDSA", hash: "SHA-256" },
        privateKey,
        resumeProof(a.origin, challenge.nonce, token, seq),
      );
      client.send({ t: "proof", signature: Buffer.from(signed).toString("base64url") });
    }
    const thief = await request(ticket, null);
    await prove(thief, ticket, null, (await key()).privateKey);
    await thief.closed();
    expect(thief.messages.map((m) => m.t)).toEqual(["challenge"]);
    expect(thief.chunks).toHaveLength(0);
    const first = await request(ticket, last);
    const second = await request(ticket, last);
    await until(() => second.messages.length === 1);
    await prove(first, ticket, last, keys.privateKey);
    await second.closed();
    expect(second.messages.map((m) => m.t)).toEqual(["challenge"]);
    await until(() => first.messages.some((m) => m.t === "replay"));
    const next = first.messages.find((m) => m.t === "ticket")!.ticket;
    expect(next !== ticket).toBe(true);
    expect(first.messages.find((m) => m.t === "replay")).toMatchObject({
      epoch: 2,
      seq: last,
      through: last,
    });
    first.send({ t: "ack", epoch: 2, seq: last });
    await until(() => first.messages.some((m) => m.t === "grant"));
    first.client.close();
    await first.closed();
    const reused = await request(ticket, null);
    await reused.closed();
    expect(reused.messages.length + reused.chunks.length).toBe(0);
    const fresh = await request(next, null);
    await prove(fresh, next, null, keys.privateKey);
    await until(() => fresh.output().includes("ready>"));
    expect(fresh.output().equals(peer.output())).toBe(true);
    expect(fresh.messages.map((m) => m.t)).toEqual(["challenge", "ticket", "replay"]);
    fresh.client.send(encodeInput(4, Buffer.from("touch replayed\r")));
    fresh.send({ t: "ack", epoch: 4, seq: last });
    await until(() => fresh.messages.some((m) => m.t === "grant"));
    expect(fresh.messages.at(-1)).toMatchObject({ t: "grant", epoch: 5, mode });
    expect(a.shellPid()).toBe(pid);
    fresh.client.send(encodeInput(5, Buffer.from("touch allowed\r")));
    if (mode === "type") await until(() => existsSync(a.file("allowed")));
    fresh.send({ t: "leave", epoch: 5 });
    await a.exited();
    expect(existsSync(a.file("replayed"))).toBe(false);
    expect(existsSync(a.file("allowed"))).toBe(mode === "type");
    expect(a.displayed(ticket) || a.displayed(next)).toBe(false);
  },
  15000,
);
