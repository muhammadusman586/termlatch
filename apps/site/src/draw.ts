import type { Point } from "./rope.js";

export type Along = Point & { at: number };
type Spot = Point & { z: number };
type Shade = { edge: string; body: string; light: string; shine: string };

export type CordLook = {
  tube: number;
  wide: number;
  gap: number;
  plain?: number;
  pieces?: number;
  root?: number;
};
export type PlugLook = { scale: number; turn: number; tip: boolean };
export type View = { top: number; bottom: number; width: number; dark: boolean };
export type Pen = CanvasRenderingContext2D;

const LEVELS = 9;
const PER_TURN = 22;
const CURVE_PARTS = 6;
const PLAIN_END = 62;
const SPARE = 120;

export function along(points: readonly Point[]): Along[] {
  let at = 0;
  let last: Point | undefined;
  return points.map((point) => {
    if (last) at += Math.hypot(point.x - last.x, point.y - last.y);
    last = point;
    return { x: point.x, y: point.y, at };
  });
}

export function smooth(nodes: readonly Point[]): Point[] {
  const last = nodes.length - 1;
  const points: Point[] = [];
  for (let i = 0; i < last; i++) {
    const a = nodes[Math.max(0, i - 1)]!;
    const b = nodes[i]!;
    const c = nodes[i + 1]!;
    const d = nodes[Math.min(last, i + 2)]!;
    for (let part = 0; part < CURVE_PARTS; part++) {
      const t = part / CURVE_PARTS;
      const mix = (p: number, q: number, r: number, s: number) =>
        0.5 *
        (2 * q +
          (r - p) * t +
          (2 * p - 5 * q + 4 * r - s) * t * t +
          (3 * q - p - 3 * r + s) * t ** 3);
      points.push({ x: mix(a.x, b.x, c.x, d.x), y: mix(a.y, b.y, c.y, d.y) });
    }
  }
  const end = nodes[last]!;
  points.push({ x: end.x, y: end.y });
  return points;
}

const shades: Shade[] = Array.from({ length: LEVELS }, (_, level) => {
  const t = (level + 0.5) / LEVELS;
  const mix = (a: number, b: number) => Math.round(a + (b - a) * t);
  return {
    edge: `rgb(${mix(96, 168)},${mix(18, 34)},${mix(14, 8)})`,
    body: `rgb(${mix(164, 255)},${mix(38, 77)},${mix(22, 31)})`,
    light: `rgb(${mix(188, 255)},${mix(58, 142)},${mix(38, 100)})`,
    shine: `rgba(255,236,222,${(0.1 + t * 0.75).toFixed(2)})`,
  };
});

function coil(points: readonly Along[], look: CordLook): Spot[] {
  const { wide, gap, plain = PLAIN_END, root = 0 } = look;
  const long = points.at(-1)!.at;
  const pace = gap / PER_TURN;
  const total = Math.max(2, Math.ceil(long / pace));
  const spots: Spot[] = [];
  let at = 0;
  for (let i = 0; i <= total; i++) {
    const far = Math.min(long, i * pace);
    while (at < points.length - 2 && points[at + 1]!.at < far) at++;
    const a = points[at]!;
    const b = points[at + 1]!;
    const span = b.at - a.at || 1;
    const t = (far - a.at) / span;
    const ux = (b.x - a.x) / span;
    const uy = (b.y - a.y) / span;
    const room = Math.max(0, Math.min(1, (long - far - plain * 0.45) / plain));
    const start = root ? Math.min(1, far / root) : 1;
    const ease = room * room * (3 - 2 * room) * start * (2 - start);
    const angle = (far / gap) * Math.PI * 2;
    const side = Math.cos(angle) * wide * ease;
    const depth = Math.sin(angle);
    const lean = depth * wide * 0.2 * ease;
    spots.push({
      x: a.x + (b.x - a.x) * t - uy * side + ux * lean,
      y: a.y + (b.y - a.y) * t + ux * side + uy * lean,
      z: ease < 0.05 ? 0.6 : depth,
    });
  }
  return spots;
}

function line(
  pen: Pen,
  part: readonly Point[],
  style: string,
  width: number,
  dx: number,
  dy: number,
): void {
  pen.beginPath();
  part.forEach((p, i) => pen[i ? "lineTo" : "moveTo"](p.x + dx, p.y + dy));
  pen.strokeStyle = style;
  pen.lineWidth = width;
  pen.stroke();
}

function shadow(
  pen: Pen,
  part: readonly Point[],
  wide: number,
  alpha: number,
  x: number,
  y: number,
  rings: number,
): void {
  for (let ring = 0; ring < rings; ring++) {
    const width = wide * (2.6 - (ring * 2.1) / rings);
    line(pen, part, `rgba(31,16,56,${alpha})`, width, wide * x, wide * y);
  }
}

export function drawCord(
  pen: Pen,
  points: readonly Along[],
  look: CordLook,
  view: View,
): void {
  const { tube, wide, gap, pieces = 1 } = look;
  const spots = coil(points, look);
  const seen = (y: number) => y > view.top - SPARE && y < view.bottom + SPARE;
  const size = Math.ceil(spots.length / pieces / PER_TURN) * PER_TURN;
  const pace = gap / PER_TURN;
  pen.lineCap = "round";
  pen.lineJoin = "round";
  const near = points.filter((p) => seen(p.y));
  if (near.length > 1) shadow(pen, near, wide, view.dark ? 0.08 : 0.046, 0.25, 1.05, 6);
  for (let piece = 0; piece < pieces; piece++) {
    const from = piece * size * pace;
    const to = from + size * pace;
    const flat = points.filter((p) => p.at >= from - 2 && p.at <= to + 2);
    if (flat.length < 2 || !flat.some((p) => seen(p.y))) continue;
    if (pieces > 1) {
      pen.globalCompositeOperation = "source-atop";
      pen.lineCap = "butt";
      shadow(pen, flat, wide, 0.09, 0.12, 0.3, 3);
      pen.lineCap = "round";
      pen.globalCompositeOperation = "source-over";
    }
    const bins = Array.from({ length: LEVELS }, (): number[] => []);
    const start = piece * size;
    const stop = Math.min(spots.length - 1, start + size);
    for (let i = start; i < stop; i += 2) {
      const { z } = spots[Math.min(stop, i + 1)]!;
      bins[Math.min(LEVELS - 1, Math.floor(((z + 1) / 2) * LEVELS))]!.push(i);
    }
    bins.forEach((bin, level) => {
      if (!bin.length) return;
      const { edge, body, light, shine } = shades[level]!;
      const stroke = (style: string, thick: number, shift: number) => {
        const dx = -tube * shift * 0.45;
        const dy = -tube * shift;
        pen.beginPath();
        for (const i of bin) {
          const a = spots[i]!;
          if (!seen(a.y)) continue;
          const b = spots[Math.min(stop, i + 1)]!;
          const c = spots[Math.min(stop, i + 2)]!;
          pen.moveTo(a.x + dx, a.y + dy);
          pen.lineTo(b.x + dx, b.y + dy);
          pen.lineTo(c.x + dx, c.y + dy);
        }
        pen.strokeStyle = style;
        pen.lineWidth = tube * thick;
        pen.stroke();
      };
      stroke(edge, 1, 0);
      stroke(body, 0.76, 0.07);
      stroke(light, 0.36, 0.17);
      if (level > 3) stroke(shine, 0.13, 0.23);
    });
  }
}

export function drawPlug(
  pen: Pen,
  end: Point,
  { scale, turn, tip }: PlugLook,
  dark: boolean,
): void {
  const gradient = (half: number, stops: [number, string][]) => {
    const fill = pen.createLinearGradient(-half, 0, half, 0);
    for (const [stop, colour] of stops) fill.addColorStop(stop, colour);
    return fill;
  };
  const block = (
    x: number,
    y: number,
    width: number,
    height: number,
    radius: number | number[],
    fill: string | CanvasGradient,
  ) => {
    pen.beginPath();
    pen.roundRect(x, y, width, height, radius);
    pen.fillStyle = fill;
    pen.fill();
  };
  pen.save();
  pen.translate(end.x, end.y);
  pen.rotate(turn);
  pen.scale(scale, scale);
  const metal = gradient(8, [
    [0, "#5b5564"],
    [0.3, "#ffffff"],
    [0.52, "#c9c4d4"],
    [0.8, "#7b7486"],
    [1, "#443e4d"],
  ]);
  const shell = gradient(15, [
    [0, dark ? "#3b2a5c" : "#0c0518"],
    [0.28, dark ? "#b9a3e6" : "#6d558f"],
    [0.42, dark ? "#7f66b4" : "#372455"],
    [0.75, dark ? "#4b3678" : "#1c0f33"],
    [1, dark ? "#281a45" : "#0a0414"],
  ]);
  if (tip) {
    block(-6, -58, 12, 32, [7, 7, 1, 1], metal);
    block(-6, -48, 12, 2.5, 0, "#17101f");
    block(-6, -39, 12, 2.5, 0, "#17101f");
  }
  block(-11, -29, 22, 7, 2, metal);
  block(-15, -23, 30, 38, [5, 5, 8, 8], shell);
  for (let i = 0; i < 4; i++) block(-15, -13 + i * 6, 30, 1.6, 0, "#00000066");
  block(-8.5, 14, 17, 13, [2, 2, 6, 6], shell);
  pen.restore();
}
