import type { Point } from "./rope.js";

export type Along = Point & { at: number };
type Spot = Point & { z: number };

export type CordLook = { tube: number; wide: number; gap: number; slack: number };
type Stranger = { port: Point; edge: number; drop: number; scale: number };
export type PlugLook = { scale: number; up: 1 | -1; turn: number; tip: boolean };

const CURVE_PARTS = 6;
const PIECE = 3;
const PLAIN_END = 62;
const STRANGER_PARTS = 80;

function measure(points: Point[]): Along[] {
  let before = points[0]!;
  let at = 0;
  return points.map((point) => {
    at += Math.hypot(point.x - before.x, point.y - before.y);
    before = point;
    return { ...point, at };
  });
}

export function trace(nodes: Point[]): Along[] {
  const last = nodes.length - 1;
  const points: Point[] = [];
  for (let i = 0; i < last; i += 1) {
    const a = nodes[Math.max(0, i - 1)]!;
    const b = nodes[i]!;
    const c = nodes[i + 1]!;
    const d = nodes[Math.min(last, i + 2)]!;
    for (let part = 0; part < CURVE_PARTS; part += 1) {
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
  const { x, y } = nodes[last]!;
  points.push({ x, y });
  return measure(points);
}

function shades(depth: number, stranger: boolean): [string, string, string, string] {
  const t = (depth + 1) / 2;
  const mix = (a: number, b: number) => Math.round(a + (b - a) * t);
  if (stranger) {
    return [
      `rgb(${mix(48, 74)},${mix(40, 62)},${mix(66, 98)})`,
      `rgb(${mix(96, 150)},${mix(86, 138)},${mix(122, 178)})`,
      `rgb(${mix(120, 190)},${mix(110, 180)},${mix(148, 214)})`,
      `rgba(244,240,255,${(0.1 + t * 0.6).toFixed(2)})`,
    ];
  }
  return [
    `rgb(${mix(96, 168)},${mix(18, 34)},${mix(14, 8)})`,
    `rgb(${mix(164, 255)},${mix(38, 77)},${mix(22, 31)})`,
    `rgb(${mix(188, 255)},${mix(58, 142)},${mix(38, 100)})`,
    `rgba(255,236,222,${(0.1 + t * 0.75).toFixed(2)})`,
  ];
}

function coil(points: Along[], length: number, { wide, gap, slack }: CordLook): Spot[] {
  const long = points.at(-1)!.at;
  const turns = Math.round(length / slack / gap);
  const samples = Math.min(5200, turns * 26);
  const radius = wide * Math.max(0.45, Math.min(1.15, length / long));
  const spots: Spot[] = [];
  let at = 0;
  for (let i = 0; i <= samples; i += 1) {
    const far = (i / samples) * long;
    while (at < points.length - 2 && points[at + 1]!.at < far) at += 1;
    const a = points[at]!;
    const b = points[at + 1]!;
    const span = b.at - a.at || 1;
    const t = (far - a.at) / span;
    const ux = (b.x - a.x) / span;
    const uy = (b.y - a.y) / span;
    const room = Math.max(0, Math.min(1, (long - far - PLAIN_END * 0.45) / PLAIN_END));
    const ease = room * room * (3 - 2 * room);
    const angle = (i / samples) * turns * Math.PI * 2;
    const side = Math.cos(angle) * radius * ease;
    const depth = Math.sin(angle);
    const lean = depth * radius * 0.2 * ease;
    spots.push({
      x: a.x + (b.x - a.x) * t - uy * side + ux * lean,
      y: a.y + (b.y - a.y) * t + ux * side + uy * lean,
      z: ease < 0.05 ? 0.6 : depth,
    });
  }
  return spots;
}

export function drawCord(
  pen: CanvasRenderingContext2D,
  points: Along[],
  length: number,
  look: CordLook,
  dark: boolean,
  stranger = false,
): void {
  const { tube, wide } = look;
  const spots = coil(points, length, look);
  const line = (part: Point[], style: string, width: number, dx: number, dy: number) => {
    pen.beginPath();
    part.forEach((p, i) => pen[i ? "lineTo" : "moveTo"](p.x + dx, p.y + dy));
    pen.strokeStyle = style;
    pen.lineWidth = width;
    pen.stroke();
  };

  pen.lineCap = "round";
  pen.lineJoin = "round";
  for (let ring = 0; ring < 9; ring += 1) {
    const shadow = `rgba(31,16,56,${dark ? 0.055 : 0.032})`;
    line(points, shadow, wide * (2.6 - ring * 0.24), wide * 0.25, wide * 1.05);
  }

  const pieces: number[] = [];
  for (let i = 0; i + PIECE < spots.length; i += PIECE) pieces.push(i);
  pieces.sort((a, b) => spots[a + 1]!.z - spots[b + 1]!.z);
  for (const i of pieces) {
    const part = spots.slice(i, i + PIECE + 1);
    const { z } = part[1]!;
    const [edge, body, light, shine] = shades(z, stranger);
    const stroke = (style: string, thick: number, shift: number) =>
      line(part, style, tube * thick, -tube * shift * 0.45, -tube * shift);
    stroke(edge, 1, 0);
    stroke(body, 0.76, 0.07);
    stroke(light, 0.36, 0.17);
    if (z > -0.2) stroke(shine, 0.13, 0.23);
  }
}

export function drawPlug(
  pen: CanvasRenderingContext2D,
  end: Point,
  { scale, up, turn, tip }: PlugLook,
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
  pen.scale(scale, scale * up);
  pen.rotate(turn);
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
  for (let i = 0; i < 4; i += 1) block(-15, -13 + i * 6, 30, 1.6, 0, "#00000066");
  block(-8.5, 14, 17, 13, [2, 2, 6, 6], shell);
  pen.restore();
}

export function drawStranger(
  pen: CanvasRenderingContext2D,
  { port, edge, drop, scale }: Stranger,
  look: CordLook,
  dark: boolean,
): void {
  const from = { x: edge + 50, y: port.y + drop * 0.7 };
  const points = measure(
    Array.from({ length: STRANGER_PARTS + 1 }, (_, i) => {
      const t = i / STRANGER_PARTS;
      const s = 1 - t;
      const mix = (a: number, b: number, c: number, d: number) =>
        s ** 3 * a + 3 * s * s * t * b + 3 * s * t * t * c + t ** 3 * d;
      return {
        x: mix(from.x, port.x + (from.x - port.x) * 0.4, port.x, port.x),
        y: mix(from.y, port.y + drop * 1.25, port.y + drop * 1.1, port.y),
      };
    }),
  );
  drawCord(pen, points, points.at(-1)!.at, { ...look, slack: 1 }, dark, true);
  drawPlug(pen, port, { scale, up: 1, turn: 0, tip: false }, dark);
}
