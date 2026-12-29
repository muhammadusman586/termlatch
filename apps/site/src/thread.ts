import { along, drawCord, drawPlug } from "./draw.js";
import type { Along } from "./draw.js";
import type { Point } from "./rope.js";
import { calm, one, pageWidth, slim, spot } from "./stage.js";
import type { Part } from "./stage.js";
import { curve, ease, heading, keep, look, size } from "./tools.js";

type Due = Point & { due: number };

function createRun(build: () => Due[], areas: HTMLElement[]): Part {
  let points: Along[] = [];
  let due: number[] = [];
  let shown = 0;
  let fresh = true;

  function target(): number {
    if (calm()) return points.length;
    const line = scrollY + innerHeight * 0.86;
    let low = 0;
    let high = due.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (due[middle]! <= line) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  return {
    areas,
    layout() {
      const made = build();
      points = along(made);
      const last = document.documentElement.scrollHeight - innerHeight * 0.16;
      let most = 0;
      due = made.map((point) => (most = Math.max(most, Math.min(point.due, last))));
      if (fresh) shown = target();
      fresh = false;
    },
    step(times) {
      const goal = target();
      for (let i = 0; i < times; i++) shown += (goal - shown) * 0.12;
      if (Math.abs(goal - shown) < 0.5) shown = goal;
    },
    draw(pen, view) {
      const visible = points.slice(0, Math.round(shown));
      if (visible.length < 8) return;
      drawCord(pen, visible, look(), view);
      const turn = heading(visible);
      drawPlug(pen, visible.at(-1)!, { scale: size(), turn, tip: true }, view.dark);
    },
  };
}

export function createStands(): Part {
  const section = one(".stands");
  const list = one(".works");
  const build = () => {
    const top = spot(section).top - 60;
    const box = spot(list);
    const x = box.left - (slim() ? 30 : Math.max(64, innerWidth * 0.058));
    const end = box.bottom + (slim() ? 4 : 0);
    const many = Math.round((end - top) / 6);
    return Array.from({ length: many + 1 }, (_, i) => {
      const t = i / many;
      const y = top + (end - top) * t;
      const sway =
        Math.sin(t * Math.PI * 3) * (slim() ? 3 : 16) * ease(keep((1 - t) * 4));
      return { x: x + sway, y, due: y + 30 };
    });
  };
  return createRun(build, [section]);
}

export function createThread(): Part {
  const made = one(".made");
  const end = one(".end");
  const spiral = one(".spiral");

  function build(): Due[] {
    const width = pageWidth();
    const lanes = [...made.querySelectorAll(".lane")].map((lane) => {
      const box = spot(lane);
      return (box.top + box.bottom) / 2;
    });
    const points: Due[] = [];
    const wave = innerHeight * 0.36;
    const bend = slim() ? 30 : 74;
    const near = slim() ? 34 : width * 0.075;

    lanes.forEach((y, i) => {
      const forward = i % 2 === 0;
      const from = i === 0 ? -60 : forward ? near : width - near;
      const to = forward ? width - near : near;
      const many = Math.ceil(Math.abs(to - from) / 6);
      for (let k = 0; k <= many; k++) {
        const t = k / many;
        const dip = Math.sin(t * Math.PI) * (slim() ? 4 : 14);
        points.push({ x: from + (to - from) * t, y: y + dip, due: y + t * wave });
      }
      const next = lanes[i + 1];
      if (next === undefined) return;
      const way = forward ? 1 : -1;
      const tall = (next - y) / 2;
      for (let k = 1; k < 40; k++) {
        const angle = (Math.PI * k) / 40;
        points.push({
          x: to + way * Math.sin(angle) * bend,
          y: y + tall - Math.cos(angle) * tall,
          due: y + wave,
        });
      }
    });

    const box = spot(spiral);
    const { wide } = look();
    const start = points.at(-1)!;
    const middle = { x: box.x, y: (box.top + box.bottom) / 2 };
    const outer = box.width / 2;
    const step = wide * 2.5;
    const turns = Math.max(1.6, (outer - wide * 2.4) / step);
    const entry = { x: middle.x + outer, y: middle.y };
    const drop = entry.y - start.y;
    const away = { x: start.x + bend * 1.6, y: start.y };
    const above = { x: entry.x, y: entry.y - drop * 0.6 };
    for (let k = 1; k <= 70; k++) {
      const t = k / 70;
      const due = start.y + wave + drop * t * 0.5;
      points.push({ ...curve(t, start, away, above, entry), due });
    }

    const whole = turns * Math.PI * 2;
    const many = Math.ceil((whole * outer) / 9);
    const since = points.at(-1)!.due;
    for (let k = 1; k <= many; k++) {
      const angle = (whole * k) / many;
      const radius = outer - (step * angle) / (Math.PI * 2);
      points.push({
        x: middle.x + Math.cos(angle) * radius,
        y: middle.y + Math.sin(angle) * radius,
        due: since + (k / many) * innerHeight * 0.3,
      });
    }
    return points;
  }

  return createRun(build, [made, end]);
}
