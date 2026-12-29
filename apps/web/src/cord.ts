import type { Scene } from "./describe.js";
import { drawCord, drawPlug, drawStranger, trace, type CordLook } from "./draw.js";
import { calm, dark, narrow } from "./media.js";
import { Clock, Rope, type Point } from "./rope.js";

export type PortName = "look" | "type";

type Parts = {
  app: HTMLElement;
  canvas: HTMLCanvasElement;
  grab: HTMLElement;
  ports: Record<PortName | "wait", HTMLElement>;
  onDrop(port: PortName | undefined): void;
};

export type Cord = { show(scene: Scene): void; wake(): void };

const AWAKE_STEPS = 156;
const CALM_STEPS = 260;
const REACH = 95;
const CLICK = 12;

const work: Scene[] = [
  "returning",
  "typing",
  "holding",
  "looking",
  "ended",
  "left",
  "lost",
  "revoked",
];
const live: Scene[] = ["typing", "holding", "looking"];
const lying: Scene[] = ["denied", "failed", "gone", "ended", "left", "lost", "revoked"];
const plugs: Partial<Record<Scene, PortName>> = {
  typing: "type",
  holding: "look",
  looking: "look",
};
const under: Partial<Record<Scene, { slim: number; wide: number; across: number }>> = {
  waiting: { slim: 58, wide: 78, across: 11 },
  code: { slim: 74, wide: 100, across: 11 },
  accepted: { slim: 40, wide: 50, across: 17 },
};
const beside: Partial<Record<Scene, number>> = {
  returning: 0.44,
  ended: 0.62,
  left: 0.62,
  lost: 0.3,
  revoked: 0.44,
};
const places: Partial<Record<Scene, { slim: Point; wide: Point }>> = {
  connecting: { slim: { x: 0.6, y: 0.6 }, wide: { x: 0.66, y: 0.62 } },
  reaching: { slim: { x: 0.6, y: 0.7 }, wide: { x: 0.66, y: 0.62 } },
  failed: { slim: { x: 0.5, y: 0.9 }, wide: { x: 0.66, y: 0.84 } },
  gone: { slim: { x: 0.5, y: 0.9 }, wide: { x: 0.66, y: 0.84 } },
  busy: { slim: { x: 0.24, y: 0.86 }, wide: { x: 0.42, y: 0.8 } },
  denied: { slim: { x: 0.5, y: 0.88 }, wide: { x: 0.66, y: 0.84 } },
  refused: { slim: { x: 0.36, y: 0.84 }, wide: { x: 0.44, y: 0.8 } },
  missing: { slim: { x: 0.14, y: 0.82 }, wide: { x: 0.08, y: 0.8 } },
};

export function createCord({ app, canvas, grab, ports, onDrop }: Parts): Cord {
  const pen = canvas.getContext("2d")!;
  const rope = new Rope();
  const clock = new Clock();
  let scene: Scene = "connecting";
  let held: Point | undefined;
  let left = 0;
  let running = false;
  let span = 0;

  const working = () => work.includes(scene);
  const flat = () => !held && lying.includes(scene);
  const up = () => (narrow.matches && working() ? -1 : 1);

  function box(name: PortName | "wait"): DOMRect {
    const base = app.getBoundingClientRect();
    const { x, y, width, height } = ports[name].getBoundingClientRect();
    return new DOMRect(x - base.left, y - base.top, width, height);
  }

  function plugged(): Point | undefined {
    const name = plugs[scene];
    if (!name) return undefined;
    const port = box(name);
    return {
      x: port.left + port.width / 2,
      y: up() > 0 ? port.bottom + 25 : port.top - 25,
    };
  }

  function goal(): Point {
    const slim = narrow.matches;
    const port = plugged();
    if (port) return port;
    const hanging = under[scene];
    if (hanging) {
      const { left, bottom } = box("wait");
      return { x: left + hanging.across, y: bottom + hanging[slim ? "slim" : "wide"] };
    }
    const { clientWidth: width, clientHeight: height } = app;
    const across = beside[scene];
    if (across) {
      return slim
        ? { x: width * (across - 0.12), y: 32 }
        : { x: width * across, y: height - 40 };
    }
    const { x, y } = places[scene]![slim ? "slim" : "wide"];
    return { x: width * x, y: height * y };
  }

  function anchor(): Point {
    const slim = narrow.matches;
    const height = app.clientHeight;
    if (!working()) return { x: -60, y: height * (slim ? 0.9 : 0.88) };
    return slim ? { x: -30, y: 22 } : { x: -50, y: height - 40 };
  }

  function slack(): number {
    if (scene === "connecting" || scene === "reaching" || under[scene]) return 1.12;
    return scene === "denied" || scene === "failed" ? 1.03 : 0.97;
  }

  function look(): CordLook {
    const size = narrow.matches
      ? working()
        ? { tube: 6, wide: 10, gap: 8.4 }
        : { tube: 8.5, wide: 17, gap: 11.5 }
      : working()
        ? { tube: 8.5, wide: 15, gap: 11.6 }
        : { tube: 13.5, wide: 30, gap: 18 };
    return { ...size, slack: slack() };
  }

  function step(times: number): void {
    const pull = {
      from: anchor(),
      goal: held ?? goal(),
      held: held !== undefined,
      weight: working() ? 0.03 : 0.2,
      tail: flat()
        ? (rest: number) => ({ x: -rest, y: 0 })
        : (rest: number) => ({ x: 0, y: up() * rest * 0.9 }),
    };
    for (let i = 0; i < times; i += 1) rope.step(pull);
  }

  function turn(): number {
    if (flat()) return 1.5;
    if (scene === "accepted" || (plugs[scene] && !held)) return 0;
    const { end, beforeEnd } = rope;
    return -Math.atan2(beforeEnd.x - end.x, up() * (beforeEnd.y - end.y)) * 0.5;
  }

  function draw(): void {
    const { clientWidth: width, clientHeight: height } = app;
    const ratio = Math.min(2, devicePixelRatio);
    const across = Math.round(width * ratio);
    const down = Math.round(height * ratio);
    if (canvas.width !== across || canvas.height !== down) {
      canvas.width = across;
      canvas.height = down;
    }
    pen.setTransform(ratio, 0, 0, ratio, 0, 0);
    pen.clearRect(0, 0, width, height);
    const scale = narrow.matches ? 0.8 : 1;
    if (scene === "busy") {
      const { left, bottom } = box("wait");
      const port = { x: left + 17, y: bottom + 25 };
      const drop = narrow.matches ? 96 : 150;
      drawStranger(pen, { port, edge: width, drop, scale }, look(), dark.matches);
    }
    drawCord(pen, trace(rope.nodes), rope.length, look(), dark.matches);
    drawPlug(
      pen,
      rope.end,
      {
        scale,
        up: flat() ? 1 : up(),
        turn: turn(),
        tip: !plugs[scene] || held !== undefined,
      },
      dark.matches,
    );
    grab.style.transform = `translate(${rope.end.x}px, ${rope.end.y}px)`;
  }

  function frame(now: number): void {
    const due = clock.steps(now);
    if (due > 0) {
      step(due);
      draw();
      left = held ? AWAKE_STEPS : left - due;
    }
    running = left > 0;
    if (running) requestAnimationFrame(frame);
  }

  function wake(): void {
    if (!rope.nodes.length) return;
    if (calm.matches) {
      step(CALM_STEPS);
      draw();
      return;
    }
    left = AWAKE_STEPS;
    if (running) return;
    running = true;
    clock.reset();
    requestAnimationFrame(frame);
  }

  function lay(): void {
    rope.measure(anchor(), goal(), slack());
    rope.lay(anchor(), goal());
    wake();
  }

  function spot({ clientX, clientY }: PointerEvent): Point {
    const base = app.getBoundingClientRect();
    return { x: clientX - base.left, y: clientY - base.top };
  }

  function nearest(place: Point): PortName | undefined {
    const far = (name: PortName) => {
      const port = box(name);
      return Math.hypot(
        place.x - port.left - port.width / 2,
        place.y - port.top - port.height / 2,
      );
    };
    const name = far("look") < far("type") ? "look" : "type";
    return far(name) <= REACH ? name : undefined;
  }

  grab.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || !live.includes(scene)) return;
    event.preventDefault();
    grab.setPointerCapture(event.pointerId);
    const from = spot(event);
    const ending = new AbortController();
    const { signal } = ending;
    let travelled = 0;
    const move = (next: PointerEvent) => {
      const place = spot(next);
      travelled = Math.max(travelled, Math.hypot(place.x - from.x, place.y - from.y));
      if (travelled <= CLICK) return;
      held = place;
      wake();
    };
    const finish = (dropped: boolean) => {
      ending.abort();
      const place = held;
      held = undefined;
      wake();
      if (place && dropped && live.includes(scene)) onDrop(nearest(place));
    };
    grab.addEventListener("pointermove", move, { signal });
    grab.addEventListener("pointerup", () => finish(true), { signal });
    grab.addEventListener("pointercancel", () => finish(false), { signal });
  });

  new ResizeObserver(() => {
    const steady = span === app.clientWidth && narrow.matches && working();
    span = app.clientWidth;
    if (rope.nodes.length) (steady ? wake : lay)();
  }).observe(app);
  dark.addEventListener("change", () => rope.nodes.length && draw());
  void document.fonts.ready.then(() => rope.nodes.length && lay());

  return {
    wake,
    show(next) {
      const stays = working() && work.includes(next) && rope.nodes.length > 0;
      scene = next;
      if (!live.includes(next)) held = undefined;
      grab.hidden = !live.includes(next);
      if (stays) {
        rope.measure(anchor(), goal(), slack());
        wake();
      } else lay();
    },
  };
}
