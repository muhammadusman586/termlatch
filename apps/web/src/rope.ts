export type Point = { x: number; y: number };
type Node = Point & { px: number; py: number };

export type Pull = {
  from: Point;
  goal: Point;
  held: boolean;
  weight: number;
  tail: (rest: number) => Point;
};

const STEP_MS = 1000 / 60;
const MAX_STEPS = 4;
const COUNT = 34;

export class Clock {
  #last: number | undefined;
  #debt = 0;

  reset(): void {
    this.#last = undefined;
    this.#debt = 0;
  }

  steps(now: number): number {
    this.#debt += this.#last === undefined ? STEP_MS : now - this.#last;
    this.#last = now;
    const due = Math.max(0, Math.round(this.#debt / STEP_MS));
    this.#debt = due > MAX_STEPS ? 0 : this.#debt - due * STEP_MS;
    return Math.min(due, MAX_STEPS);
  }
}

export class Rope {
  nodes: Node[] = [];
  length = 0;

  get #rest(): number {
    return this.length / (COUNT - 1);
  }

  get end(): Point {
    return this.nodes[COUNT - 1]!;
  }

  get beforeEnd(): Point {
    return this.nodes[COUNT - 2]!;
  }

  measure(from: Point, to: Point, slack: number): void {
    this.length = (Math.hypot(to.x - from.x, to.y - from.y) + 60) * slack;
  }

  lay(from: Point, to: Point): void {
    this.nodes = Array.from({ length: COUNT }, (_, i) => {
      const t = i / (COUNT - 1);
      const x = from.x + (to.x - from.x) * t;
      const y = from.y + (to.y - from.y) * t;
      return { x, y, px: x, py: y };
    });
  }

  step({ from, goal, held, weight, tail }: Pull): void {
    const { nodes } = this;
    const rest = this.#rest;
    for (const node of nodes) {
      const x = node.x + (node.x - node.px) * 0.93;
      const y = node.y + (node.y - node.py) * 0.93 + weight;
      node.px = node.x;
      node.py = node.y;
      node.x = x;
      node.y = y;
    }

    const end = nodes[COUNT - 1]!;
    const ease = held ? 0.6 : 0.2;
    const hold = {
      x: end.px + (goal.x - end.px) * ease,
      y: end.py + (goal.y - end.py) * ease,
    };
    const offset = tail(rest);
    const pin = () => {
      Object.assign(nodes[0]!, from);
      Object.assign(nodes[1]!, { x: from.x + rest, y: from.y });
      Object.assign(end, hold);
      Object.assign(nodes[COUNT - 2]!, { x: hold.x + offset.x, y: hold.y + offset.y });
    };

    for (let turn = 0; turn < 26; turn += 1) {
      pin();
      for (let i = 0; i < COUNT - 1; i += 1) {
        const a = nodes[i]!;
        const b = nodes[i + 1]!;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const far = Math.hypot(dx, dy) || 1;
        const push = ((far - rest) / far) * 0.5;
        a.x += dx * push;
        a.y += dy * push;
        b.x -= dx * push;
        b.y -= dy * push;
      }
      for (let i = 1; i < COUNT - 2; i += 1) {
        const a = nodes[i - 1]!;
        const b = nodes[i]!;
        const c = nodes[i + 1]!;
        const x = (a.x + c.x) / 2 - b.x;
        const y = (a.y + c.y) / 2 - b.y;
        b.x += x * 0.12;
        b.y += y * 0.12;
      }
    }
    pin();
  }
}
