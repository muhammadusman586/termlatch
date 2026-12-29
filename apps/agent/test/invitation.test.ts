import { expect, it, vi } from "vitest";
import { PROTOCOL_VERSION } from "@termlatch/protocol";
import { invitation } from "../src/invitation.ts";

function hello(invite: string) {
  return JSON.stringify({ t: "hello", v: PROTOCOL_VERSION, method: "loopback", invite });
}

it("creates independent single-use invitations", () => {
  const first = invitation();
  const second = invitation();
  expect(first.token !== second.token).toBe(true);
  expect(first.consume(hello(second.token))).toBe(false);
  expect(first.consume(hello(first.token))).toBe(true);
  expect(first.consume(hello(first.token))).toBe(false);
});

it("expires at exactly five minutes", () => {
  vi.useFakeTimers();
  try {
    const early = invitation();
    const late = invitation();
    vi.advanceTimersByTime(299999);
    expect(early.consume(hello(early.token))).toBe(true);
    vi.advanceTimersByTime(1);
    expect(late.consume(hello(late.token))).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});
