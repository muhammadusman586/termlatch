import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  encodeInput,
  MAX_FRAME_BYTES,
  type AgentMessage,
  type Mode,
} from "@termlatch/protocol";
import { expect, it, vi } from "vitest";
import { ensureHelper, type Shell } from "../src/shell.ts";
import { startSession } from "../src/session.ts";

function setup(mode: Mode = "type") {
  let output!: Parameters<Shell["onOutput"]>[0];
  let exit!: Parameters<Shell["onExit"]>[0];
  const shell = {
    onOutput: (fn) => {
      output = fn;
    },
    onExit: (fn) => {
      exit = fn;
    },
    pause: vi.fn(),
    resume: vi.fn(),
    write: vi.fn(),
    resize: vi.fn(),
    stop: vi.fn(),
  } satisfies Shell;
  const frames: (AgentMessage | Uint8Array)[] = [];
  const close = vi.fn();
  const session = startSession(
    { send: (frame) => frames.push(frame), close },
    mode,
    () => shell,
  );
  const grant = frames[0];
  if (!grant || grant instanceof Uint8Array || grant.t !== "grant")
    throw Error("No grant");
  const { epoch } = grant;
  const stale = epoch === 1 ? 2 : epoch - 1;
  function send(t: string, fields: object) {
    session.receive(JSON.stringify({ t, epoch, ...fields }));
  }
  return { ...session, output, exit, frames, shell, epoch, stale, send, close };
}

it("orders raw bytes, size changes and exit after the grant", () => {
  const s = setup();
  const size = { cols: 120, rows: 40 };
  const bytes = Buffer.alloc(MAX_FRAME_BYTES + 1, 0xff);
  s.output(bytes);
  s.send("resize", size);
  s.output(Buffer.of(0));
  s.receive(encodeInput(s.epoch, Buffer.of(0, 255, 3)));
  expect(s.shell.write).toHaveBeenCalledWith(Uint8Array.of(0, 255, 3));
  expect(s.shell.resize).toHaveBeenCalledWith(size);
  s.send("ack", { seq: 4 });
  s.exit({ exitCode: 7 });
  expect(s.frames).toEqual([
    { t: "grant", epoch: s.epoch, seq: 0, cols: 80, rows: 24, mode: "type" },
    bytes.subarray(0, MAX_FRAME_BYTES),
    Buffer.of(255),
    { t: "size", ...size },
    Buffer.of(0),
    { t: "exit", code: 7 },
  ]);
  expect(s.close).toHaveBeenCalledOnce();
  s.stop();
  expect(s.shell.stop).not.toHaveBeenCalled();
});

it.each(["view", "type"] as const)(
  "ignores unauthorized %s writes and resizes, counts only current acks",
  (mode) => {
    const s = setup(mode);
    const epoch = mode === "type" ? s.stale : s.epoch;
    s.receive(encodeInput(epoch, Buffer.of(3)));
    s.send("resize", { cols: 90, rows: 30, epoch });
    expect(s.shell.write).not.toHaveBeenCalled();
    expect(s.shell.resize).not.toHaveBeenCalled();
    expect(s.frames).toHaveLength(1);
    for (let i = 0; i < 16; i++) s.output(Buffer.alloc(MAX_FRAME_BYTES));
    expect(s.shell.pause).toHaveBeenCalledOnce();
    s.send("ack", { seq: 16, epoch: s.stale });
    s.send("ack", { seq: 8 });
    s.send("ack", { seq: 2 });
    expect(s.shell.resume).not.toHaveBeenCalled();
    s.send("ack", { seq: 9 });
    s.send("ack", { seq: 16 });
    expect(s.shell.resume).toHaveBeenCalledOnce();
    expect(s.close).not.toHaveBeenCalled();
  },
);

it("bounds pending size messages and includes them in the cumulative ack", () => {
  const s = setup();
  for (let i = 0; i < 512; i++) s.send("resize", { cols: 80, rows: 24 });
  expect(s.shell.pause).toHaveBeenCalledOnce();
  s.send("ack", { seq: 512 });
  expect(s.shell.resume).toHaveBeenCalledOnce();
  s.send("ack", { seq: 513 });
  expect(s.shell.stop).toHaveBeenCalledOnce();
});

it.each([
  "{",
  '{"t":"exit","code":0}',
  Buffer.alloc(4),
  Buffer.alloc(MAX_FRAME_BYTES + 1),
  JSON.stringify({ t: "hello", v: 1, method: "loopback", invite: "a".repeat(43) }),
])("closes on invalid or repeated frames %#", (frame) => {
  const s = setup();
  s.receive(frame);
  s.stop();
  expect(s.shell.stop).toHaveBeenCalledOnce();
  expect(s.close).toHaveBeenCalledOnce();
});

it.runIf(process.platform === "darwin")(
  "repairs only the installed architecture's helper and is idempotent",
  () => {
    const root = mkdtempSync(join(tmpdir(), "termlatch-"));
    try {
      const dir = join(root, "prebuilds", `darwin-${process.arch}`);
      mkdirSync(dir, { recursive: true });
      const helper = join(dir, "spawn-helper");
      writeFileSync(join(dir, "pty.node"), "");
      writeFileSync(helper, "");
      chmodSync(helper, 0o644);
      ensureHelper(root);
      ensureHelper(root);
      expect(statSync(helper).mode & 0o777).toBe(0o744);
    } finally {
      rmSync(root, { recursive: true });
    }
  },
);

it("advances grants in order without resetting size or outstanding output", () => {
  const s = setup();
  s.send("resize", { cols: 110, rows: 32 });
  for (let i = 0; i < 16; i++) s.output(Buffer.alloc(MAX_FRAME_BYTES));
  s.grant("type");
  expect(s.frames.at(-1)).toEqual({
    t: "grant",
    epoch: s.epoch + 1,
    mode: "type",
    seq: 17,
    cols: 110,
    rows: 32,
  });
  s.receive(encodeInput(s.epoch, Buffer.of(65)));
  s.send("ack", { seq: 17 });
  expect(s.shell.write).not.toHaveBeenCalled();
  expect(s.shell.resume).not.toHaveBeenCalled();
  s.receive(encodeInput(s.epoch + 1, Buffer.of(66)));
  expect(s.shell.write).toHaveBeenCalledOnce();
  s.send("ack", { epoch: s.epoch + 1, seq: 17 });
  expect(s.shell.resume).toHaveBeenCalledOnce();
});

it("cuts off both directions with a full window before any ack", () => {
  const s = setup();
  for (let i = 0; i < 16; i++) s.output(Buffer.alloc(MAX_FRAME_BYTES));
  expect(s.shell.pause).toHaveBeenCalledOnce();
  s.stop();
  s.receive(encodeInput(s.epoch, Buffer.of(1)));
  s.send("ack", { seq: 16 });
  s.send("resize", { cols: 90, rows: 32 });
  s.output(Buffer.of(1));
  s.grant("type");
  expect(s.frames).toHaveLength(17);
  expect(s.shell.write).not.toHaveBeenCalled();
  expect(s.shell.resume).not.toHaveBeenCalled();
  expect(s.shell.resize).not.toHaveBeenCalled();
  expect(s.shell.stop).toHaveBeenCalledOnce();
});
