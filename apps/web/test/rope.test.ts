import { describe, expect, it } from "vitest";
import { Clock, Rope } from "../src/rope.js";

function steps(rate: number, seconds: number): number {
  const clock = new Clock();
  let total = 0;
  for (let i = 0; i < rate * seconds; i += 1) total += clock.steps((i * 1000) / rate);
  return total;
}

describe("clock", () => {
  it.each([30, 60, 75, 120, 144, 240])("steps 60 times a second at %i Hz", (rate) => {
    expect(Math.abs(steps(rate, 10) - 600)).toBeLessThanOrEqual(2);
  });

  it("steps once a frame at an uneven 60 Hz", () => {
    const clock = new Clock();
    const wobble = [0, 1.5, -1.5, 2, -2, 0.5, -1];
    const due = Array.from({ length: 70 }, (_, i) =>
      clock.steps((i * 1000) / 60 + wobble[i % wobble.length]!),
    );
    expect(new Set(due)).toEqual(new Set([1]));
  });

  it("does not catch up after a long pause", () => {
    const clock = new Clock();
    clock.steps(0);
    expect(clock.steps(60_000)).toBe(4);
    expect(clock.steps(60_000 + 1000 / 60)).toBe(1);
  });
});

it("brings the plug to its place and settles", () => {
  const rope = new Rope();
  const from = { x: -50, y: 700 };
  const goal = { x: 640, y: 690 };
  rope.measure(from, goal, 0.97);
  rope.lay(from, { x: 100, y: 300 });
  const pull = {
    from,
    goal,
    held: false,
    weight: 0.03,
    tail: (rest: number) => ({ x: 0, y: rest * 0.9 }),
  };
  for (let i = 0; i < 156; i += 1) rope.step(pull);
  expect(rope.end.x).toBeCloseTo(goal.x, 3);
  expect(rope.end.y).toBeCloseTo(goal.y, 3);
  const before = rope.nodes.map(({ x, y }) => ({ x, y }));
  rope.step(pull);
  rope.nodes.forEach((node, i) => {
    expect(Math.hypot(node.x - before[i]!.x, node.y - before[i]!.y)).toBeLessThan(0.5);
  });
});
