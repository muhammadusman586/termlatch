import { expect, it, vi } from "vitest";
import { Admission } from "../src/limits.js";
import { RoomState } from "../src/room.js";

function peer() {
  return { send: vi.fn(), close: vi.fn() };
}

it("limits registration and refuses reuse for five minutes", () => {
  const gate = new Admission();
  for (let n = 0; n < 12; n++) expect(gate.register("a", String(n), 0)).toBe(true);
  expect(gate.register("a", "overflow", 59999)).toBe(false);
  expect(gate.register("a", "overflow", 60000)).toBe(true);
  expect(gate.register("b", "0", 299999)).toBe(false);
  expect(gate.register("b", "0", 300000)).toBe(true);
});

it("limits concurrent sockets separately from opens per IP per minute", () => {
  const gate = new Admission();
  for (let i = 0; i < 32; i++) expect(gate.enter("a")).toBe(true);
  expect(gate.enter("b")).toBe(false);
  gate.leave();
  expect(gate.enter("b")).toBe(true);
  const fresh = new Admission();
  for (let n = 0; n < 60; n++) expect(fresh.allow("a", "opens", 0)).toBe(true);
  expect(fresh.allow("a", "opens", 59999)).toBe(false);
  expect(fresh.allow("a", "opens", 60000)).toBe(true);
});

it("holds at most 64 registrations and 256 rate buckets", () => {
  const gate = new Admission();
  for (let i = 0; i < 64; i++) expect(gate.register(String(i), String(i), 0)).toBe(true);
  expect(gate.register("more", "more", 0)).toBe(false);
  const rates = new Admission();
  for (let i = 0; i < 256; i++) expect(rates.allow(String(i), "opens", 0)).toBe(true);
  expect(rates.allow("more", "opens", 0)).toBe(false);
  expect(rates.allow("more", "opens", 60000)).toBe(true);
});

it("releases an idle candidate without extending the five-minute lifetime", () => {
  vi.useFakeTimers();
  try {
    const room = new RoomState();
    const agent = peer(),
      idle = peer(),
      browser = peer();
    expect(room.register(agent)).toBe(true);
    room.receive(agent, JSON.stringify({ t: "challenge", body: "a..b.c.d" }));
    expect(room.join(idle)).toBe(true);
    vi.advanceTimersByTime(30000);
    expect(idle.close).toHaveBeenCalledOnce();
    expect(room.join(browser)).toBe(true);
    room.receive(browser, JSON.stringify({ t: "offer", body: "a..b.e.f" }));
    vi.advanceTimersByTime(269999);
    expect(agent.close).not.toHaveBeenCalled();
    expect(browser.close).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(agent.close).toHaveBeenCalledOnce();
    expect(browser.close).toHaveBeenCalledOnce();
    expect(room.join(peer())).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});

it("ends a return room at 60 seconds without changing invitation expiry", () => {
  vi.useFakeTimers();
  try {
    const returning = peer(),
      inviting = peer();
    new RoomState().register(returning, 300000, true);
    new RoomState().register(inviting);
    vi.advanceTimersByTime(59999);
    expect(returning.close).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(returning.close).toHaveBeenCalledOnce();
    expect(inviting.close).not.toHaveBeenCalled();
    vi.advanceTimersByTime(240000);
    expect(inviting.close).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});
