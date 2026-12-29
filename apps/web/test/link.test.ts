import { beforeEach, expect, it, vi } from "vitest";

const connectTerminal = vi.hoisted(() => vi.fn());
vi.mock("@termlatch/pairing/browser", () => ({ connectTerminal }));

const invite = "a".repeat(43);
const pairing = `#v1.${"b".repeat(22)}.${"c".repeat(43)}`;
const replaceState = vi.fn((_state: unknown, _title: string, url: string) => {
  location.href = `http://127.0.0.1:5000${url}`;
  location.hash = "";
});
const location = {
  host: "127.0.0.1:5000",
  pathname: "/",
  search: "",
  href: "",
  hash: "",
};

async function visit(hash: string) {
  Object.assign(location, { hash, href: `http://127.0.0.1:5000/${hash}` });
  vi.resetModules();
  return import("../src/link.js");
}

function pairingEvents() {
  const seen: unknown[] = [];
  return {
    seen,
    code: (code: string) => seen.push(code),
    accepted: () => seen.push("accepted"),
    text: (text: string) => seen.push(text),
    binary: (data: Uint8Array) => seen.push(data),
    close: (outcome: string) => seen.push(outcome),
  };
}

beforeEach(() => {
  vi.stubGlobal("location", location);
  vi.stubGlobal("history", { replaceState });
  replaceState.mockClear();
  connectTerminal.mockReset();
  connectTerminal.mockImplementation(() => {
    expect(location.hash).toBe(pairing);
    replaceState(null, "", "/");
    return { send: vi.fn(), close: vi.fn(), done: new Promise(() => {}) };
  });
});

it("keeps the loopback link on the WebSocket", async () => {
  const { firstLink } = await visit(`#${invite}`);
  expect(firstLink).toMatchObject({ kind: "loopback", invite });
  expect(connectTerminal).not.toHaveBeenCalled();
  expect(location.href).not.toContain("#");
});

it("starts WebRTC on arrival for a pairing link and hands on no secret", async () => {
  const { firstLink } = await visit(pairing);
  expect(connectTerminal).toHaveBeenCalledOnce();
  expect(connectTerminal.mock.results[0]!.type).toBe("return");
  expect(JSON.stringify(firstLink)).toBe('{"kind":"pairing"}');
  expect(location.href).not.toContain("#");
});

it.each(["", "#short", "#v1.short", "#v2.x.y"])("finds no link in %j", async (hash) => {
  const { firstLink } = await visit(hash);
  expect(firstLink).toBeUndefined();
  expect(connectTerminal).not.toHaveBeenCalled();
  expect(location.href).not.toContain("#");
});

it.each([`#${invite}`, pairing])(
  "clears a link opened during a live session without using it",
  async (hash) => {
    const { takeLink } = await visit("");
    Object.assign(location, { hash, href: `http://127.0.0.1:5000/${hash}` });
    expect(takeLink(true)).toBeUndefined();
    expect(connectTerminal).not.toHaveBeenCalled();
    expect(location.href).not.toContain("#");
  },
);

it.each([
  ["type", "lost"],
  ["view", "lost"],
  ["closed", "lost"],
  ["lost", "lost"],
  ["stopped", "stopped"],
  ["busy", "busy"],
  ["failed", "failed"],
])("keeps early events in order and reads %s as %s", async (outcome, end) => {
  const done = Promise.withResolvers<string>();
  connectTerminal.mockReturnValue({ send: vi.fn(), close: vi.fn(), done: done.promise });
  const { webRtc } = await import("../src/webrtc.js");
  const connect = webRtc();
  const [showCode, terminal] = connectTerminal.mock.calls[0]!;
  showCode("0427");
  terminal.text("grant");
  const events = pairingEvents();
  connect(events);
  expect(events.seen).toEqual([]);
  await Promise.resolve();
  terminal.accepted();
  terminal.close();
  done.resolve(outcome);
  await done.promise;
  await Promise.resolve();
  expect(events.seen).toEqual(["0427", "grant", "accepted", end]);
});

it("clears the link and fails quietly when pairing refuses to start", async () => {
  Object.assign(location, { hash: pairing, href: `http://127.0.0.1:5000/${pairing}` });
  connectTerminal.mockImplementation(() => {
    throw new Error("Local origin required");
  });
  const { webRtc } = await import("../src/webrtc.js");
  const events = pairingEvents();
  webRtc()(events);
  await Promise.resolve();
  expect(events.seen).toEqual(["failed"]);
  expect(location.href).not.toContain("#");
});
