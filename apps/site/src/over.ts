import { along, drawCord, drawPlug } from "./draw.js";
import type { CordLook, Pen, View } from "./draw.js";
import type { Point } from "./rope.js";
import { createShell } from "./shell.js";
import { calm, one, pageWidth, slim, spot } from "./stage.js";
import type { Part, Wake } from "./stage.js";
import { curve, draggable, ease, heading, keep, place } from "./tools.js";
import { there } from "./word.js";

const COUNT = 460;
const LEAD = 0.62;
const WRITING = 105;
const REACH = 120;

const glide = () => (calm() ? "instant" : "smooth");

export function createOver(wake: Wake): Part & { again(): void } {
  const slot = one(".word");
  const here = one(".here");
  const port = one(".here .port");
  const grab = one(".grab-over");
  const mood = one(".here .mood");
  const button = one(".pull");
  const points = Array.from({ length: COUNT }, () => ({ x: 0, y: 0, vx: 0, vy: 0 }));
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", there);
  const long = path.getTotalLength();
  const letters = points.map((_, i) => path.getPointAtLength((long * i) / (COUNT - 1)));
  const shell = createShell(one(".here .deck"), {
    onExit: () => scrollTo({ top: 0, behavior: glide() }),
  });
  let word: Point[] = [];
  let line: Point[] = [];
  let laid = false;
  let shown = scrollY > 40 ? 1 : 0;
  let seated = false;
  let arriving = false;
  let drag: Point | undefined;
  let hand: Point | undefined;

  const progress = () => keep(scrollY / Math.max(1, spot(here).top));

  function goal(i: number, p: number) {
    const s = i / (COUNT - 1);
    const t = ease(keep(p * (1 + LEAD) - LEAD * (1 - s)));
    const from = word[i]!;
    const to = line[i]!;
    return { s, t, x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
  }

  function layout(): void {
    const box = spot(slot);
    const scale = box.width / 640;
    const tall = box.height / 200;
    const from = { x: box.left - 30 * scale, y: box.top + 92 * tall };
    word = letters.map(({ x, y }) => ({ x: from.x + x * scale, y: from.y + y * tall }));
    const width = pageWidth();
    const seat = spot(port);
    const end = { x: seat.x, y: seat.top - (slim() ? 18 : 24) };
    const start = calm() ? { x: width + 60, y: end.y - 90 } : word[0]!;
    const bend = calm()
      ? { x: width * 0.92, y: end.y - 30 }
      : { x: width * (slim() ? 1.42 : 1.06), y: start.y + (slim() ? 120 : 240) };
    const drop = { x: end.x, y: end.y - (slim() ? 420 : 330) };
    line = letters.map((_, i) => curve(i / (COUNT - 1), start, bend, drop, end));
    if (laid && shown === 1) return;
    laid = true;
    points.forEach((point, i) => {
      const { x, y } = goal(i, progress());
      point.x = x;
      point.y = y;
    });
  }

  function step(times: number): void {
    move(times);
    greet();
  }

  function move(times: number): void {
    const p = progress();
    if (calm()) {
      shown = 1;
      points.forEach((point, i) => Object.assign(point, word[i]));
      return sit(true);
    }
    if (p > 0.15) shown = 1;
    for (let time = 0; time < times; time++) {
      shown = Math.min(1, shown + 1 / WRITING);
      points.forEach((point, i) => {
        const to = goal(i, p);
        if (drag) {
          const share = ease(keep((to.s - 0.7) / 0.3));
          to.x += drag.x * share;
          to.y += drag.y * share;
        } else if (hand && to.t < 0.98) {
          const dx = point.x - hand.x;
          const dy = point.y - hand.y;
          const far = Math.hypot(dx, dy) || 1;
          if (far < REACH) {
            const push = (1 - far / REACH) ** 2 * 30;
            to.x += (dx / far) * push;
            to.y += (dy / far) * push;
          }
        }
        point.vx = (point.vx + (to.x - point.x) * 0.2) * 0.62;
        point.vy = (point.vy + (to.y - point.y) * 0.2) * 0.62;
        point.x += point.vx;
        point.y += point.vy;
      });
    }
    sit(p > 0.93 && !drag);
  }

  function sit(now: boolean): void {
    if (now === seated) return;
    seated = now;
    mood.textContent = now ? "Typing" : "Nothing plugged in";
    if (now) void shell.wake("pnpm test");
    else shell.sleep();
  }

  function greet(): void {
    if (!arriving || !seated || Math.abs(here.getBoundingClientRect().top) > 2) return;
    arriving = false;
    shell.focus();
  }

  const style = (): CordLook =>
    slim()
      ? { tube: 4.8, wide: 7.6, gap: 6.2, plain: 30, pieces: 30 }
      : {
          tube: Math.max(8, innerWidth * 0.0072),
          wide: Math.max(14, innerWidth * 0.0135),
          gap: Math.max(10.6, innerWidth * 0.0096),
          pieces: 30,
        };

  function draw(pen: Pen, view: View): void {
    const scale = slim() ? 0.72 : 1.1;
    const visible = points.slice(0, Math.max(8, Math.round(COUNT * ease(shown))));
    const end = visible.at(-1)!;
    const last = line.at(-1)!;
    const inside = seated && !calm() && Math.hypot(end.x - last.x, end.y - last.y) < 5;
    const turn = inside ? Math.PI : heading(visible);
    drawCord(pen, along(visible), style(), view);
    drawPlug(pen, end, { scale, turn, tip: !inside }, view.dark);
    if (calm()) {
      drawCord(pen, along(line), style(), view);
      drawPlug(pen, last, { scale, turn: Math.PI, tip: false }, view.dark);
    }
    place(grab, end, view.width);
  }

  function come(): void {
    here.scrollIntoView({ behavior: glide() });
    arriving = matchMedia("(pointer: fine)").matches;
    wake();
  }

  button.addEventListener("click", come);
  draggable(grab, {
    ready: () => !seated,
    begin: () => (drag = { x: 0, y: 0 }),
    move: (by) => {
      drag = by;
      wake();
    },
    end: () => {
      drag = undefined;
      wake();
      come();
    },
  });
  addEventListener(
    "pointermove",
    ({ pageX, pageY, pointerType }) => {
      if (pointerType !== "mouse" || calm()) return;
      const near = points.some(
        (p) => Math.abs(p.x - pageX) < REACH && Math.abs(p.y - pageY) < REACH,
      );
      if (!near && !hand) return;
      hand = near ? { x: pageX, y: pageY } : undefined;
      wake(60);
    },
    { passive: true },
  );

  return {
    areas: [one(".far"), here],
    layout,
    step,
    draw,
    again() {
      arriving = false;
      scrollTo({ top: 0, behavior: "instant" });
      shown = calm() ? 1 : 0;
      wake(260);
      button.focus({ preventScroll: true });
    },
  };
}
