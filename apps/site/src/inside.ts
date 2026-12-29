import { calm, one, slim, spot } from "./stage.js";
import type { Part, Wake } from "./stage.js";
import { between, keep } from "./tools.js";

type Colour = [red: number, green: number, blue: number];

const KEYS_OUT = "git status ⏎   pnpm test ⏎   cat notes.txt ⏎   ls ⏎   ";
const SCREEN_BACK =
  "On branch retry-queue   ✓ clock.test.ts   ✓ store.test.ts   41 passed   ";
const TONES = 9;
const RIB_PARTS = 18;

const shade = (stops: Colour[]) =>
  Array.from({ length: TONES }, (_, i) => {
    const at = Math.min(2.999, (i / (TONES - 1)) * 3);
    const k = Math.floor(at);
    const from = stops[k]!;
    const to = stops[k + 1]!;
    const mix = (n: 0 | 1 | 2) => Math.round(from[n] + (to[n] - from[n]) * (at - k));
    return `rgb(${mix(0)},${mix(1)},${mix(2)})`;
  });

const paint = {
  front: shade([
    [118, 22, 10],
    [214, 52, 20],
    [255, 84, 36],
    [255, 176, 140],
  ]),
  back: shade([
    [58, 10, 14],
    [104, 22, 18],
    [138, 32, 20],
    [160, 48, 32],
  ]),
};

export function createInside(wake: Wake): Part {
  const section = one(".inside");
  const frame = one(".inside .frame");
  const canvas = one<HTMLCanvasElement>(".inside canvas");
  const pen = canvas.getContext("2d")!;
  let p = 0;
  let clock = 0;

  const target = () => {
    if (calm()) return 1;
    const { top, height } = spot(section);
    return keep((scrollY - top + innerHeight * 0.35) / (height - innerHeight * 0.75));
  };

  function step(times: number): void {
    const goal = target();
    for (let i = 0; i < times; i++) p += (goal - p) * 0.2;
    if (Math.abs(goal - p) < 0.0005) p = goal;
    if (!calm()) clock += times;
    const open = between(p, 0.56, 0.84);
    frame.style.setProperty("--open", open.toFixed(3));
    const { top, bottom } = section.getBoundingClientRect();
    const seen = bottom > 0 && top < innerHeight && !document.hidden;
    if (open > 0.02 && seen && !calm()) wake(2);
  }

  function rib(
    x: number,
    gap: number,
    wide: number,
    lean: number,
    front: boolean,
    width: number,
  ): void {
    const from = front ? 0 : Math.PI;
    pen.beginPath();
    for (let i = 0; i <= RIB_PARTS; i++) {
      const angle = from + (Math.PI * i) / RIB_PARTS;
      const px = x + (angle / (Math.PI * 2)) * gap + Math.sin(angle) * lean;
      pen[i ? "lineTo" : "moveTo"](px, Math.cos(angle) * wide);
    }
    pen.save();
    paint[front ? "front" : "back"].forEach((colour, i) => {
      const t = i / (TONES - 1);
      pen.strokeStyle = colour;
      pen.lineWidth = Math.max(0.6, width * (1 - t * 0.94));
      pen.stroke();
      pen.translate((-width * 0.2) / TONES, (-width * 0.12) / TONES);
    });
    pen.restore();
  }

  function lanes(width: number, height: number, open: number, edge: number): void {
    const size = slim() ? 19 : Math.max(22, width * 0.02);
    pen.save();
    pen.beginPath();
    pen.rect(edge, 0, width - edge * 2, height);
    pen.clip();
    pen.globalAlpha = between(open, 0.45, 0.9);
    pen.font = `400 ${size}px "Termlatch Mono", Menlo, monospace`;
    pen.textBaseline = "middle";
    const letter = pen.measureText("m").width;
    const lane = (text: string, y: number, direction: 1 | -1, colour: string) => {
      const long = text.length * letter;
      const shift = (clock * 1.1) % long;
      pen.fillStyle = colour;
      for (let x = (direction > 0 ? shift : -shift) - long; x < width; x += long) {
        pen.fillText(text, x, y);
      }
    };
    lane(KEYS_OUT, height * 0.09, -1, "#ff9a6e");
    lane(SCREEN_BACK, height * 0.09 + size * 1.9, 1, "#d3b6ff");
    pen.restore();
  }

  function draw(): void {
    const width = frame.clientWidth;
    const height = frame.clientHeight;
    const small = slim();
    const ratio = Math.min(small ? 2 : 1.5, devicePixelRatio);
    const across = Math.round(width * ratio);
    const down = Math.round(height * ratio);
    if (canvas.width !== across || canvas.height !== down) {
      canvas.width = across;
      canvas.height = down;
    }
    pen.setTransform(ratio, 0, 0, ratio, 0, 0);
    pen.clearRect(0, 0, width, height);
    const zoom = between(p, 0.06, 0.58) ** 1.6;
    const open = between(p, 0.56, 0.84);
    const mix = (a: number, b: number) => a + (b - a) * zoom;
    const wide = mix(small ? 16 : 29, height * 0.62);
    const gap = mix(small ? 11 : 18.4, small ? width / 4.2 : width / 9);
    const thick = mix(small ? 8.5 : 14, gap * 0.98);
    const lean = wide * mix(0.2, 0.07);
    const half = width / 2;
    const rest = small ? 0.05 : 0.12;
    const part = (x: number) => {
      const d = x - half;
      const far = Math.abs(d);
      const edge = half - (half - far) * (1 - open * (1 - rest));
      return half + Math.sign(d || 1) * (far > half ? far : edge);
    };
    pen.lineCap = "round";
    pen.lineJoin = "round";
    pen.save();
    pen.translate(0, height / 2);
    const many = Math.ceil(half / gap) + 2;
    const narrow = thick * (1 - open * (small ? 0.72 : 0.45));
    const ribs: number[] = [];
    for (let i = -many; i <= many; i++) ribs.push(part(half + (i - 0.25) * gap));
    if (zoom > 0.4) {
      pen.fillStyle = getComputedStyle(canvas).color;
      pen.globalAlpha = between(zoom, 0.4, 0.75);
      pen.fillRect(0, -height / 2, width, height);
      pen.globalAlpha = 1;
    }
    const bulge = lean * (1 - open * (small ? 0.75 : 0.4));
    const tight = gap * (1 - open * 0.7);
    for (const x of ribs) rib(x + bulge * open, tight, wide, bulge, false, narrow);
    for (const x of ribs) rib(x - bulge * open, tight, wide, bulge, true, narrow);
    pen.restore();
    if (open > 0.02) lanes(width, height, open, width * rest * 0.5 + narrow * 0.7);
  }

  return { areas: [section], layout: () => (p = target()), step, draw };
}
