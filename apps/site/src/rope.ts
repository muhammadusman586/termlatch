export type Point = { x: number; y: number };
type Node = Point & { px: number; py: number };

export type Pull = {
  from: Point;
  lead?: Point;
  goal: Point | undefined;
  held?: boolean;
  weight: number;
  floor?: number | undefined;
};

const COUNT = 34;
const TURNS = 26;
const SETTLE = 240;

export class Rope {
  nodes: Node[] = [];
  length = 0;

  get end(): Point {
    return this.nodes[COUNT - 1]!;
  }

  get beforeEnd(): Point {
    return this.nodes[COUNT - 2]!;
  }

  measure(from: Point, to: Point, slack: number): void {
    this.length = (Math.hypot(to.x - from.x, to.y - from.y) + 60) * slack;
  }

  settle(pull: Pull, to: Point, slack: number): void {
    const { from } = pull;
    this.measure(from, to, slack);
    this.nodes = Array.from({ length: COUNT }, (_, i) => {
      const t = i / (COUNT - 1);
      const x = from.x + (to.x - from.x) * t;
      const y = from.y + (to.y - from.y) * t;
      return { x, y, px: x, py: y };
    });
    this.step(pull, SETTLE);
  }

  step(pull: Pull, times: number): void {
    for (let i = 0; i < times; i++) this.#move(pull);
  }

  #move({ from, lead = { x: 1, y: 0 }, goal, held, weight, floor }: Pull): void {
    const { nodes } = this;
    const first = nodes[0]!;
    const second = nodes[1]!;
    const before = nodes[COUNT - 2]!;
    const end = nodes[COUNT - 1]!;
    const rest = this.length / (COUNT - 1);
    for (const node of nodes) {
      const x = node.x + (node.x - node.px) * 0.93;
      const y = node.y + (node.y - node.py) * 0.93 + weight;
      node.px = node.x;
      node.py = node.y;
      node.x = x;
      node.y = y;
    }
    const ease = held ? 0.6 : 0.2;
    const hold = goal && {
      x: end.px + (goal.x - end.px) * ease,
      y: end.py + (goal.y - end.py) * ease,
    };
    const pin = () => {
      first.x = from.x;
      first.y = from.y;
      second.x = from.x + lead.x * rest;
      second.y = from.y + lead.y * rest;
      if (!hold) return;
      end.x = hold.x;
      end.y = hold.y;
      before.x = hold.x;
      before.y = hold.y + rest * 0.9;
    };
    const last = hold ? COUNT - 2 : COUNT - 1;
    for (let turn = 0; turn < TURNS; turn++) {
      pin();
      for (let i = 0; i < COUNT - 1; i++) {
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
      for (let i = 1; i < last; i++) {
        const a = nodes[i - 1]!;
        const b = nodes[i]!;
        const c = nodes[i + 1]!;
        b.x += ((a.x + c.x) / 2 - b.x) * 0.12;
        b.y += ((a.y + c.y) / 2 - b.y) * 0.12;
      }
    }
    pin();
    if (floor === undefined) return;
    for (const node of nodes) {
      if (node.y < floor) continue;
      node.y = floor;
      node.px = node.x - (node.x - node.px) * 0.7;
      node.py = floor;
    }
  }
}
