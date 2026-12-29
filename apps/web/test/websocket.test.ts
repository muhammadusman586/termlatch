import { afterEach, expect, it, vi } from "vitest";
import { webSocket } from "../src/websocket.js";

afterEach(() => vi.unstubAllGlobals());

it("never reports a refusal, even when the socket has closed", () => {
  const socket = { readyState: 1, send: vi.fn(), addEventListener: vi.fn() };
  vi.stubGlobal(
    "WebSocket",
    Object.assign(
      vi.fn(function () {
        return socket;
      }),
      { OPEN: 1 },
    ),
  );
  const { send } = webSocket("ws://127.0.0.1/")({
    open: vi.fn(),
    text: vi.fn(),
    binary: vi.fn(),
    close: vi.fn(),
  });
  expect(send("a")).toBe(true);
  socket.readyState = 3;
  expect(send("b")).toBe(true);
  expect(socket.send.mock.calls).toEqual([["a"]]);
});
