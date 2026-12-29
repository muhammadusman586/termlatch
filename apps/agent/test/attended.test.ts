import { afterEach, expect, it, vi } from "vitest";
import {
  readReturn,
  returnFrame,
  encodeInput,
  type ReturnRecord,
} from "@termlatch/protocol";
import { returnPeer, signingKey, digest } from "@termlatch/pairing/mac";
import { attended } from "../src/attended.ts";
import type { Shell } from "../src/shell.ts";

vi.mock("@termlatch/pairing/mac", async (original) => ({
  ...(await original<typeof import("@termlatch/pairing/mac")>()),
  returnPeer: vi.fn(),
}));
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function initialSession() {
  const control = new AbortController();
  const close = vi.fn();
  const activate = vi.fn(() => true);
  const frames: (string | Uint8Array)[] = [];
  const replacements: ReturnRecord[] = [];
  const send = (data: string | Uint8Array) => {
    frames.push(data);
    const msg = readReturn(data);
    if (msg?.t === "replace") replacements.push(msg.record);
  };
  let hooks!: Parameters<typeof returnPeer>[5];
  let deadline = 0;
  vi.mocked(returnPeer).mockImplementation((_, _mac, _phone, time, _prompt, events) => {
    hooks = events;
    deadline = time;
    return { connected: () => true, send, close, activate };
  });
  let exit!: Parameters<Shell["onExit"]>[0];
  let output!: Parameters<Shell["onOutput"]>[0];
  const shell: Shell = {
    stop: vi.fn(async () => {}),
    pause: vi.fn(),
    resume: vi.fn(),
    write: vi.fn(),
    resize: vi.fn(),
    onOutput(fn) {
      output = fn;
    },
    onExit(fn) {
      exit = fn;
    },
  };
  const owner = attended(
    "http://127.0.0.1:9999",
    "type",
    { send, close: () => control.abort(), signal: control.signal },
    () => shell,
    async () => undefined,
    vi.fn(),
  );
  const pair = await signingKey();
  owner.receive(returnFrame({ v: 1, t: "key", phone: pair.publicKey }));
  async function saved(generation: number) {
    await vi.waitFor(() => expect(replacements.length).toBe(generation), { interval: 5 });
    const record = replacements[generation - 1]!;
    return returnFrame({
      t: "saved",
      v: 1,
      id: record.id,
      generation,
      digest: await digest(record),
    });
  }
  return {
    owner,
    shell,
    output,
    exit,
    control,
    saved,
    frames,
    replacements,
    close,
    activate,
    get hooks() {
      return hooks;
    },
    get deadline() {
      return deadline;
    },
  };
}
async function setup() {
  const first = await initialSession();
  const {
    owner,
    output,
    control,
    frames,
    saved,
    replacements,
    close,
    activate,
    shell,
    exit,
  } = first;
  owner.receive(await saved(1));
  output(Buffer.from("history"));
  frames.length = 0;
  control.abort();
  const { hooks, deadline } = first;
  expect(hooks.eligible(1)).toBe(false);
  expect(hooks.eligible(0)).toBe(true);
  expect(hooks.eligible(null)).toBe(true);
  owner.receive(encodeInput(1, Buffer.of(1)));
  const ack = JSON.stringify({ t: "ack", epoch: 2, seq: 1 });
  const receipt = returnFrame({
    v: 1,
    t: "granted",
    id: replacements[0]!.id,
    generation: 2,
    epoch: 3,
  });
  return {
    hooks,
    shell,
    close,
    activate,
    frames,
    exit,
    output,
    owner,
    saved,
    deadline,
    ack,
    receipt,
  };
}

for (const stage of ["waiting", "storage", "replay", "grant"]) {
  it.each(["lost", "stop", "view", "exit", "expiry"])(
    "invalidates " + stage + " on %s and ignores delayed writes",
    async (reason) => {
      const s = await setup();
      if (stage !== "waiting") {
        s.hooks.approved(null);
        const saved = await s.saved(2);
        expect(s.frames.some((data) => typeof data !== "string")).toBe(false);
        if (stage !== "storage") s.hooks.receive(saved);
        if (stage === "grant") s.hooks.receive(s.ack);
      }
      if (reason === "lost") s.hooks.lost();
      if (reason === "stop") s.owner.stop();
      if (reason === "view") s.owner.viewOnly();
      if (reason === "exit") s.exit({ exitCode: 0 });
      if (reason === "expiry") {
        vi.spyOn(Date, "now").mockReturnValue(s.deadline);
        s.hooks.receive(stage === "grant" ? s.receipt : s.ack);
      }
      await s.owner.done;
      expect(s.close).toHaveBeenCalledOnce();
      expect(s.shell.stop).toHaveBeenCalledTimes(reason === "exit" ? 0 : 1);
      const count = s.frames.length;
      s.hooks.approved(null);
      s.hooks.receive(s.receipt);
      s.hooks.receive(encodeInput(3, Buffer.of(1)));
      s.output(Buffer.from("late"));
      expect(s.frames).toHaveLength(count);
      expect(s.shell.write).not.toHaveBeenCalled();
      expect(s.activate).not.toHaveBeenCalled();
    },
  );
}
it("holds the shell paused until the ordered grant receipt just before expiry", async () => {
  const s = await setup();
  s.hooks.approved(null);
  s.hooks.receive(await s.saved(2));
  s.hooks.receive(s.ack);
  s.output(Buffer.from("tail"));
  expect(s.shell.resume).not.toHaveBeenCalled();
  vi.spyOn(Date, "now").mockReturnValue(s.deadline - 1);
  s.hooks.receive(s.receipt);
  expect(s.activate).toHaveBeenCalledOnce();
  expect(s.shell.resume).toHaveBeenCalledOnce();
  s.hooks.receive(encodeInput(1, Buffer.of(1)));
  s.hooks.receive(encodeInput(3, Buffer.of(2)));
  expect(s.shell.write).toHaveBeenCalledOnce();
  s.hooks.receive(JSON.stringify({ t: "leave", epoch: 3 }));
  await s.owner.done;
  expect(s.shell.stop).toHaveBeenCalledOnce();
});
it("refuses input as the first reply to the grant", async () => {
  const s = await setup();
  s.hooks.approved(null);
  s.hooks.receive(await s.saved(2));
  s.hooks.receive(s.ack);
  s.hooks.receive(encodeInput(3, Buffer.of(1)));
  await s.owner.done;
  expect(s.shell.write).not.toHaveBeenCalled();
  expect(s.activate).not.toHaveBeenCalled();
});

it.each(["input", "reply", "output", "timer", "loss"])(
  "checks absolute heartbeat expiry before %s when the Mac wakes",
  async (first) => {
    const s = await setup();
    s.hooks.approved(null);
    s.hooks.receive(await s.saved(2));
    s.hooks.receive(s.ack);
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    s.hooks.receive(s.receipt);
    vi.advanceTimersByTime(5000);
    const pulse = readReturn(s.frames.at(-1));
    if (pulse?.t !== "pulse") throw Error("Missing pulse");
    s.frames.length = 0;
    vi.setSystemTime(Date.now() + 90000);
    const reply = returnFrame({ v: 1, t: "alive", nonce: pulse.nonce });
    const input = encodeInput(3, Buffer.of(1));
    if (first === "reply") s.hooks.receive(reply);
    if (first === "output") s.output(Buffer.of(2));
    if (first === "timer") vi.advanceTimersByTime(5000);
    if (first === "loss") s.hooks.lost();
    s.hooks.receive(input);
    s.hooks.receive(reply);
    s.output(Buffer.of(3));
    expect(s.shell.write).not.toHaveBeenCalled();
    expect(s.frames.length).toBe(0);
    expect(s.shell.stop).toHaveBeenCalledOnce();
  },
);

it("drops the journal on enrolment timeout but keeps the ordinary session usable", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const s = await initialSession();
  vi.advanceTimersByTime(10000);
  for (let seq = 1; seq <= 513; seq++) {
    s.output(Buffer.alloc(16384));
    s.owner.receive(JSON.stringify({ t: "ack", epoch: 1, seq }));
  }
  s.owner.receive(encodeInput(1, Buffer.of(1)));
  expect(s.shell.write).toHaveBeenCalledOnce();
  s.control.abort();
  expect(s.shell.stop).toHaveBeenCalledOnce();
  expect(
    s.frames.some((data) => typeof data === "string" && data.includes("reload-off")),
  ).toBe(false);
});
