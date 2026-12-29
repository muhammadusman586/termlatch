import type { Pen, View } from "./draw.js";

export type Wake = (time?: number) => void;
export type Part = {
  areas: HTMLElement[];
  layout(): void;
  step(times: number): void;
  draw(pen: Pen, view: View): void;
};
export type Stage = { wake: Wake; refit(): void };

const SPARE = 160;
const PACE = 1000 / 60;
const STILL_STEPS = 260;

const night = matchMedia("(prefers-color-scheme: dark)");
const still = matchMedia("(prefers-reduced-motion: reduce)");
const narrow = matchMedia("(max-width: 760px)");

export const slim = () => narrow.matches;
export const calm = () => still.matches;

export function one<T extends Element = HTMLElement>(
  name: string,
  from: ParentNode = document,
): T {
  const node = from.querySelector<T>(name);
  if (!node) throw new Error(`Missing ${name}`);
  return node;
}

export function spot(node: Element) {
  const box = node.getBoundingClientRect();
  return {
    left: box.left + scrollX,
    right: box.right + scrollX,
    top: box.top + scrollY,
    bottom: box.bottom + scrollY,
    width: box.width,
    height: box.height,
    x: box.left + scrollX + box.width / 2,
  };
}

export function pageWidth(): number {
  return document.documentElement.clientWidth;
}

export function createStage(
  canvas: HTMLCanvasElement,
  { step, draw, layout }: Omit<Part, "areas">,
): Stage {
  const pen = canvas.getContext("2d")!;
  let last: number | undefined;
  let debt = 0;
  let left = 0;
  let running = false;

  function paint(): void {
    const width = pageWidth();
    const height = innerHeight + SPARE * 2;
    const ratio = Math.min(2, devicePixelRatio);
    const across = Math.round(width * ratio);
    const down = Math.round(height * ratio);
    if (canvas.width !== across || canvas.height !== down) {
      canvas.width = across;
      canvas.height = down;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    }
    const bottom = document.documentElement.scrollHeight;
    const top = Math.max(0, Math.min(scrollY - SPARE, bottom - height));
    canvas.style.transform = `translateY(${top}px)`;
    pen.setTransform(ratio, 0, 0, ratio, 0, -top * ratio);
    pen.clearRect(0, top, width, height);
    draw(pen, { top, bottom: top + height, width, dark: night.matches });
  }

  function frame(now: number): void {
    debt += last === undefined ? PACE : now - last;
    last = now;
    let due = Math.max(0, Math.round(debt / PACE));
    debt = due > 4 ? 0 : debt - due * PACE;
    due = Math.min(4, due);
    if (due) {
      step(due);
      paint();
      left -= due;
    }
    running = left > 0;
    if (running) requestAnimationFrame(frame);
  }

  function wake(time = 150): void {
    if (calm()) {
      step(STILL_STEPS);
      paint();
      return;
    }
    left = Math.max(left, time);
    if (running) return;
    running = true;
    last = undefined;
    debt = 0;
    requestAnimationFrame(frame);
  }

  function refit(): void {
    layout();
    wake();
  }

  addEventListener("scroll", () => (calm() ? paint() : wake(40)), { passive: true });
  for (const media of [night, still, narrow]) media.addEventListener("change", refit);
  new ResizeObserver(refit).observe(document.body);
  return { wake, refit };
}
