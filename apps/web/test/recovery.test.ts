import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { savedTerminal, StoredRecovery } from "../src/recovery.js";

type Act = (lock: unknown) => Promise<void> | undefined;

const ticket = "a".repeat(42) + "A";
let stored: Map<string, string>;
let requests: Act[];
let settled: string | undefined;

const never = new Promise<never>(() => {});
const saved = () => JSON.parse(stored.get("termlatch-terminal") ?? "null") as unknown;
const reopen = () => {
  const recovery = savedTerminal()!;
  void recovery.reopen().then((found) => (settled = found));
  return recovery;
};
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const isReleased = async (held: Promise<void> | undefined) => {
  let released = false;
  void Promise.resolve(held).then(() => (released = true));
  await pass(0);
  return released;
};

beforeEach(() => {
  vi.useFakeTimers();
  stored = new Map([["termlatch-terminal", JSON.stringify({ id: "one", ticket })]]);
  requests = [];
  settled = undefined;
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  });
  vi.stubGlobal("navigator", {
    locks: {
      request: (_name: string, _options: unknown, act: Act) => {
        requests.push(act);
        return never;
      },
    },
  });
  vi.stubGlobal("indexedDB", { open: () => ({}) });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("stops waiting for a lock request that never settles", async () => {
  reopen();
  await pass(2999);
  expect(settled).toBeUndefined();
  await pass(1);
  expect(settled).toBe("elsewhere");
});

it("releases a lock that is granted too late", async () => {
  reopen();
  await pass(3000);
  expect(await isReleased(requests[0]!({}))).toBe(true);
  expect(settled).toBe("elsewhere");
});

it("stops waiting for a database that never answers and frees the lock", async () => {
  const recovery = reopen();
  const held = requests[0]!({});
  await pass(4999);
  expect(settled).toBeUndefined();
  await pass(1);
  expect(settled).toBe("missing");
  recovery.forget();
  expect(saved()).toBeNull();
  await pass(5000);
  expect(await isReleased(held)).toBe(true);
});

it("prepares nothing when the lock or the database never answers", async () => {
  vi.useRealTimers();
  let key: string | undefined = "none yet";
  void new StoredRecovery().prepare().then((made) => (key = made));
  await vi.waitFor(() => expect(requests).toHaveLength(1));
  await vi.waitFor(() => expect(key).toBeUndefined(), 3000);
  expect(await Promise.resolve(requests[0]!({}))).toBeUndefined();
});

it("keeps the Look choice beside the newest ticket and clears it with it", () => {
  const recovery = savedTerminal()!;
  expect(recovery.look).toBe(false);
  recovery.look = true;
  recovery.keep(ticket.replace("a", "b"));
  expect(saved()).toEqual({ id: "one", ticket: ticket.replace("a", "b"), look: true });
  expect(savedTerminal()!.look).toBe(true);
  recovery.look = false;
  expect(saved()).toEqual({ id: "one", ticket: ticket.replace("a", "b") });
  recovery.look = true;
  recovery.forget();
  expect(saved()).toBeNull();
  recovery.look = false;
  recovery.look = true;
  expect(saved()).toBeNull();
});
