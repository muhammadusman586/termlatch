import { along, drawCord, drawPlug, smooth } from "./draw.js";
import type { CordLook, Pen, View } from "./draw.js";
import type { Point, Rope } from "./rope.js";
import { slim } from "./stage.js";

type RopeState = { seat?: Point; held?: Point | undefined; flat?: boolean };
type Drag = {
  ready(): boolean;
  begin(): void;
  move(by: Point): void;
  end(moved: boolean): void;
};

const EDGE = 42;
const FIRM = 8;

export const keep = (t: number) => Math.max(0, Math.min(1, t));
export const ease = (t: number) => t * t * (3 - 2 * t);
export const between = (t: number, from: number, to: number) =>
  ease(keep((t - from) / (to - from)));
export const size = () => (slim() ? 0.8 : 1.2);
export const look = (): CordLook =>
  slim() ? { tube: 8.5, wide: 16, gap: 11 } : { tube: 14, wide: 29, gap: 18.4 };
export const under = (box: { x: number; bottom: number }): Point => ({
  x: box.x,
  y: box.bottom + 24 * size(),
});

export function curve(t: number, a: Point, b: Point, c: Point, d: Point): Point {
  const s = 1 - t;
  const mix = (p: number, q: number, r: number, u: number) =>
    s ** 3 * p + 3 * s * s * t * q + 3 * s * t * t * r + t ** 3 * u;
  return { x: mix(a.x, b.x, c.x, d.x), y: mix(a.y, b.y, c.y, d.y) };
}

export function heading(points: readonly Point[]): number {
  const end = points.at(-1)!;
  const before = points.at(-6) ?? points[0]!;
  return Math.atan2(end.x - before.x, before.y - end.y);
}

export function drawRope(
  pen: Pen,
  rope: Rope,
  { seat, held, flat = false }: RopeState,
  view: View,
  style = look(),
): void {
  drawCord(pen, along(smooth(rope.nodes)), style, view);
  const { end, beforeEnd } = rope;
  const inside = seat && !held && Math.hypot(end.x - seat.x, end.y - seat.y) < 6;
  const lean = flat
    ? Math.atan2(end.x - beforeEnd.x, beforeEnd.y - end.y)
    : -Math.atan2(beforeEnd.x - end.x, beforeEnd.y - end.y) * 0.5;
  drawPlug(pen, end, { scale: size(), turn: inside ? 0 : lean, tip: !inside }, view.dark);
}

export function place(grab: HTMLElement, { x, y }: Point, width: number): void {
  const across = Math.max(EDGE, Math.min(x, width - EDGE));
  grab.style.transform = `translate(${across}px, ${y}px)`;
}

export function draggable(grab: HTMLElement, { ready, begin, move, end }: Drag): void {
  grab.addEventListener("pointerdown", (event) => {
    if (event.button || !ready()) return;
    event.preventDefault();
    grab.setPointerCapture(event.pointerId);
    const from = { x: event.pageX, y: event.pageY };
    const ending = new AbortController();
    const { signal } = ending;
    let far = 0;
    begin();
    const slide = (next: PointerEvent) => {
      const by = { x: next.pageX - from.x, y: next.pageY - from.y };
      far = Math.max(far, Math.hypot(by.x, by.y));
      if (far > FIRM) move(by);
    };
    const finish = () => {
      ending.abort();
      end(far > FIRM);
    };
    grab.addEventListener("pointermove", slide, { signal });
    grab.addEventListener("pointerup", finish, { signal });
    grab.addEventListener("pointercancel", finish, { signal });
  });
}
