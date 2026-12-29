import {
  ask,
  boot,
  calm,
  compact,
  current,
  go,
  later,
  one,
  onScreen,
  phone,
  root,
} from "../shared/core.js";
import "./pair.js";

const app = one(".app");
const canvas = one(".cord");
const pen = canvas.getContext("2d");
const grab = one(".grab");
const count = 34;
const rope = [];
let rest = 20;
let width = 0;
let height = 0;
let held;
let plugged = true;
let awake = 0;
let running = false;

const work = ["live", "held", "look", "ended", "left", "lost", "revoked"];
const done = ["ended", "left", "lost", "revoked"];
const flat = [...done, "denied", "failed"];
const lying = () => !held && flat.includes(current());
const below = { wait: [58, 78], code: [74, 100], choose: [40, 50] };

const slim = () => compact() || width <= 760;
const up = () => (slim() && work.includes(current()) ? -1 : 1);

function port() {
  const screen = current();
  const name = { start: "toy", live: "live", held: "look", look: "look" }[screen];
  if (!name || (screen === "start" && !plugged)) return;
  const box = one(`[data-port="${name}"]`).getBoundingClientRect();
  const base = app.getBoundingClientRect();
  const middle = box.left + box.width / 2 - base.left;
  return up() > 0
    ? { x: middle, y: box.bottom - base.top + 25 }
    : { x: middle, y: box.top - base.top - 25 };
}

function free() {
  const screen = current();
  const low = phone ? 47 : 0;
  if (below[screen]) {
    const box = one('[data-port="wait"]').getBoundingClientRect();
    const base = app.getBoundingClientRect();
    return {
      x: box.left + 17 - base.left - (screen === "choose" ? 0 : 6),
      y: box.bottom - base.top + below[screen][slim() ? 0 : 1],
    };
  }
  const beside = { ended: 0.62, left: 0.62, lost: 0.3, revoked: 0.44 }[screen];
  if (beside) {
    return slim()
      ? { x: width * (beside - 0.12), y: low + 32 }
      : { x: width * beside, y: height - 40 };
  }
  const [small, wide] = {
    connecting: [
      [0.6, 0.6],
      [0.66, 0.62],
    ],
    reach: [
      [0.6, 0.7],
      [0.66, 0.62],
    ],
    failed: [
      [0.5, 0.9],
      [0.66, 0.84],
    ],
    busy: [
      [0.24, 0.86],
      [0.42, 0.8],
    ],
    denied: [
      [0.5, 0.88],
      [0.66, 0.84],
    ],
    refused: [
      [0.36, 0.84],
      [0.44, 0.8],
    ],
    nolink: [
      [0.14, 0.82],
      [0.08, 0.8],
    ],
    start: [
      [0.62, 0.84],
      [0.62, 0.84],
    ],
  }[screen];
  const [x, y] = slim() ? small : wide;
  return { x: width * x, y: height * y };
}

function anchor() {
  const screen = current();
  const low = phone ? 47 : 0;
  if (screen === "start") {
    return slim()
      ? { x: -40, y: one(".toy").offsetTop + 66 }
      : { x: -60, y: height * 0.725 };
  }
  if (!work.includes(screen)) return { x: -60, y: height * (slim() ? 0.9 : 0.88) };
  return slim() ? { x: -30, y: low + 22 } : { x: -50, y: height - 40 };
}

function slack() {
  const screen = current();
  if (["connecting", "reach", ...Object.keys(below)].includes(screen)) return 1.12;
  if (["denied", "failed"].includes(screen)) return 1.03;
  if (screen === "start") return slim() ? 0.99 : 1.04;
  return 0.97;
}

function lay() {
  const from = anchor();
  const to = port() ?? free();
  rope.length = 0;
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const x = from.x + (to.x - from.x) * t;
    const y = from.y + (to.y - from.y) * t;
    rope.push({ x, y, px: x, py: y });
  }
  measure();
}

function measure() {
  const from = anchor();
  const to = port() ?? free();
  rest = ((Math.hypot(to.x - from.x, to.y - from.y) + 60) * slack()) / (count - 1);
}

function step() {
  const from = anchor();
  const goal = held ?? port() ?? free();
  const last = count - 1;
  const pull = work.includes(current()) ? 0.03 : 0.2;
  for (const node of rope) {
    const x = node.x + (node.x - node.px) * 0.93;
    const y = node.y + (node.y - node.py) * 0.93 + pull;
    node.px = node.x;
    node.py = node.y;
    node.x = x;
    node.y = y;
  }
  const end = rope[last];
  const ease = held ? 0.6 : 0.2;
  const hold = {
    x: end.px + (goal.x - end.px) * ease,
    y: end.py + (goal.y - end.py) * ease,
  };
  const pinned = () => {
    Object.assign(rope[0], from);
    Object.assign(end, hold);
    const flat = lying();
    Object.assign(rope[last - 1], {
      x: hold.x - (flat ? rest : 0),
      y: hold.y + (flat ? 0 : up() * rest * 0.9),
    });
    Object.assign(rope[1], { x: from.x + rest, y: from.y });
  };
  for (let turn = 0; turn < 26; turn++) {
    pinned();
    for (let i = 0; i < last; i++) {
      const a = rope[i];
      const b = rope[i + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const far = Math.hypot(dx, dy) || 1;
      const push = ((far - rest) / far) * 0.5;
      a.x += dx * push;
      a.y += dy * push;
      b.x -= dx * push;
      b.y -= dy * push;
    }
    for (let i = 1; i < last - 1; i++) {
      const a = rope[i - 1];
      const b = rope[i];
      const c = rope[i + 1];
      const x = (a.x + c.x) / 2 - b.x;
      const y = (a.y + c.y) / 2 - b.y;
      b.x += x * 0.12;
      b.y += y * 0.12;
    }
  }
  pinned();
}

function curve() {
  const points = [];
  const each = 6;
  for (let i = 0; i < count - 1; i++) {
    const a = rope[Math.max(0, i - 1)];
    const b = rope[i];
    const c = rope[i + 1];
    const d = rope[Math.min(count - 1, i + 2)];
    for (let k = 0; k < each; k++) {
      const t = k / each;
      const mix = (p, q, r, s) =>
        0.5 *
        (2 * q +
          (r - p) * t +
          (2 * p - 5 * q + 4 * r - s) * t * t +
          (3 * q - p - 3 * r + s) * t ** 3);
      points.push({ x: mix(a.x, b.x, c.x, d.x), y: mix(a.y, b.y, c.y, d.y) });
    }
  }
  points.push({ x: rope[count - 1].x, y: rope[count - 1].y });
  let sum = 0;
  points[0].at = 0;
  for (let i = 1; i < points.length; i++) {
    sum += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    points[i].at = sum;
  }
  return points;
}

function shade(depth, other) {
  const t = (depth + 1) / 2;
  const mix = (a, b) => Math.round(a + (b - a) * t);
  if (other)
    return [
      `rgb(${mix(48, 74)},${mix(40, 62)},${mix(66, 98)})`,
      `rgb(${mix(96, 150)},${mix(86, 138)},${mix(122, 178)})`,
      `rgb(${mix(120, 190)},${mix(110, 180)},${mix(148, 214)})`,
      `rgba(244,240,255,${(0.1 + t * 0.6).toFixed(2)})`,
    ];
  return [
    `rgb(${mix(96, 168)},${mix(18, 34)},${mix(14, 8)})`,
    `rgb(${mix(164, 255)},${mix(38, 77)},${mix(22, 31)})`,
    `rgb(${mix(188, 255)},${mix(58, 142)},${mix(38, 100)})`,
    `rgba(255,236,222,${(0.1 + t * 0.75).toFixed(2)})`,
  ];
}

function sizes() {
  const screen = current();
  const busy = work.includes(screen);
  if (slim())
    return busy ? { tube: 6, wide: 10, gap: 8.4 } : { tube: 8.5, wide: 17, gap: 11.5 };
  return busy ? { tube: 8.5, wide: 15, gap: 11.6 } : { tube: 13.5, wide: 30, gap: 18 };
}

function drawCord(points, natural, turning, other) {
  const { tube, wide, gap } = sizes();
  const long = points.at(-1).at;
  const turns = Math.round(turning / gap);
  const samples = Math.min(5200, turns * 26);
  const radius = wide * Math.max(0.45, Math.min(1.15, natural / long));
  const plain = 62;
  const spots = [];
  let at = 0;
  for (let i = 0; i <= samples; i++) {
    const far = (i / samples) * long;
    while (at < points.length - 2 && points[at + 1].at < far) at++;
    const a = points[at];
    const b = points[at + 1];
    const span = b.at - a.at || 1;
    const t = (far - a.at) / span;
    const ux = (b.x - a.x) / span;
    const uy = (b.y - a.y) / span;
    const room = Math.max(0, Math.min(1, (long - far - plain * 0.45) / plain));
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

  pen.lineCap = "round";
  pen.lineJoin = "round";
  const dark = root.dataset.theme === "dark";
  for (let ring = 0; ring < 9; ring++) {
    pen.beginPath();
    points.forEach((p, i) =>
      pen[i ? "lineTo" : "moveTo"](p.x + wide * 0.25, p.y + wide * 1.05),
    );
    pen.strokeStyle = `rgba(31,16,56,${dark ? 0.055 : 0.032})`;
    pen.lineWidth = wide * (2.6 - ring * 0.24);
    pen.stroke();
  }

  const pieces = [];
  const size = 3;
  for (let i = 0; i + size < spots.length; i += size) pieces.push(i);
  pieces.sort((a, b) => spots[a + 1].z - spots[b + 1].z);
  for (const i of pieces) {
    const part = spots.slice(i, i + size + 1);
    const colour = shade(part[1].z, other);
    const stroke = (style, thick, shift) => {
      pen.beginPath();
      part.forEach((p, k) =>
        pen[k ? "lineTo" : "moveTo"](p.x - shift * 0.45, p.y - shift),
      );
      pen.strokeStyle = style;
      pen.lineWidth = thick;
      pen.stroke();
    };
    stroke(colour[0], tube, 0);
    stroke(colour[1], tube * 0.76, tube * 0.07);
    stroke(colour[2], tube * 0.36, tube * 0.17);
    if (part[1].z > -0.2) stroke(colour[3], tube * 0.13, tube * 0.23);
  }
}

function stranger() {
  const box = one('[data-port="wait"]').getBoundingClientRect();
  const base = app.getBoundingClientRect();
  const x = box.left + 17 - base.left;
  const y = box.bottom - base.top + 25;
  const drop = slim() ? 96 : 150;
  const from = { x: width + 50, y: y + drop * 0.7 };
  const points = [];
  let at = 0;
  for (let i = 0; i <= 80; i++) {
    const t = i / 80;
    const s = 1 - t;
    const mix = (a, b, c, d) =>
      s ** 3 * a + 3 * s * s * t * b + 3 * s * t * t * c + t ** 3 * d;
    const spot = {
      x: mix(from.x, x + (from.x - x) * 0.4, x, x),
      y: mix(from.y, y + drop * 1.25, y + drop * 1.1, y),
    };
    const last = points.at(-1);
    if (last) at += Math.hypot(spot.x - last.x, spot.y - last.y);
    points.push({ ...spot, at });
  }
  drawCord(points, at, at, true);
  drawPlug({ x, y }, { x, y: y + 20 }, true);
}

function drawPlug(end, tail, seated) {
  const scale = slim() ? 0.8 : 1;
  const lean = Math.atan2(tail.x - end.x, up() * (tail.y - end.y)) * 0.5;
  pen.save();
  pen.translate(end.x, end.y);
  pen.scale(scale, scale * (lying() ? 1 : up()));
  const down = lying();
  pen.rotate(down ? 1.5 : seated || current() === "choose" ? 0 : -lean);
  const metal = pen.createLinearGradient(-8, 0, 8, 0);
  [
    [0, "#5b5564"],
    [0.3, "#ffffff"],
    [0.52, "#c9c4d4"],
    [0.8, "#7b7486"],
    [1, "#443e4d"],
  ].forEach(([stop, colour]) => metal.addColorStop(stop, colour));
  const shell = pen.createLinearGradient(-15, 0, 15, 0);
  const night = root.dataset.theme === "dark";
  [
    [0, night ? "#3b2a5c" : "#0c0518"],
    [0.28, night ? "#b9a3e6" : "#6d558f"],
    [0.42, night ? "#7f66b4" : "#372455"],
    [0.75, night ? "#4b3678" : "#1c0f33"],
    [1, night ? "#281a45" : "#0a0414"],
  ].forEach(([stop, colour]) => shell.addColorStop(stop, colour));
  const block = (x, y, w, h, r, fill) => {
    pen.beginPath();
    pen.roundRect(x, y, w, h, r);
    pen.fillStyle = fill;
    pen.fill();
  };
  if (!seated) {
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

function place(end) {
  grab.style.transform = `translate(${end.x}px, ${end.y}px)`;
}

function draw() {
  const ratio = Math.min(2, devicePixelRatio);
  if (
    canvas.width !== Math.round(width * ratio) ||
    canvas.height !== Math.round(height * ratio)
  ) {
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  }
  pen.setTransform(ratio, 0, 0, ratio, 0, 0);
  pen.clearRect(0, 0, width, height);
  if (current() === "busy") stranger();
  const natural = rest * (count - 1);
  const end = rope[count - 1];
  drawCord(curve(), natural, natural / slack());
  drawPlug(end, rope[count - 2], Boolean(port() && !held));
  place(end);
}

function frame() {
  step();
  draw();
  if (held || performance.now() < awake) requestAnimationFrame(frame);
  else running = false;
}

function wake(time = 2600) {
  if (calm) {
    for (let i = 0; i < 260; i++) step();
    draw();
    return;
  }
  awake = performance.now() + time;
  if (!running) {
    running = true;
    requestAnimationFrame(frame);
  }
}

function size() {
  width = app.clientWidth;
  height = app.clientHeight;
}

function spot(event) {
  const base = app.getBoundingClientRect();
  return { x: event.clientX - base.left, y: event.clientY - base.top };
}

function nearest(place) {
  const names = current() === "start" ? ["toy"] : ["look", "live"];
  const base = app.getBoundingClientRect();
  return names
    .map((name) => {
      const box = one(`[data-port="${name}"]`).getBoundingClientRect();
      const x = box.left + box.width / 2 - base.left;
      const y = box.top + box.height / 2 - base.top;
      return { name, far: Math.hypot(place.x - x, place.y - y) };
    })
    .sort((a, b) => a.far - b.far)[0];
}

function grabbable() {
  const screen = current();
  return (
    ["start", "live", "held", "look"].includes(screen) || (screen === "lost" && later)
  );
}

grab.addEventListener("pointerdown", (event) => {
  if (!grabbable()) return;
  event.preventDefault();
  grab.setPointerCapture(event.pointerId);
  held = spot(event);
  let travelled = 0;
  const from = held;
  const move = (next) => {
    held = spot(next);
    travelled = Math.max(travelled, Math.hypot(held.x - from.x, held.y - from.y));
    if (current() === "start" && travelled > 12) root.dataset.toy = "out";
  };
  const end = () => {
    grab.removeEventListener("pointermove", move);
    const target = nearest(held);
    const screen = current();
    held = undefined;
    if (screen === "start") {
      plugged = travelled < 12 ? !plugged : target.far < 95;
      root.dataset.toy = plugged ? "in" : "out";
    } else if (travelled > 12) {
      if (target.far > 95) {
        if (screen !== "lost") ask(true);
      } else if (screen === "lost") one("[data-do=retry]").click();
      else if (target.name === "live") {
        if (screen === "look") one(".jack[data-mode=live]").click();
        else go("live");
      } else if (screen === "live") go("held");
    }
    wake();
  };
  grab.addEventListener("pointermove", move);
  grab.addEventListener("pointerup", end, { once: true });
  grab.addEventListener("pointercancel", end, { once: true });
  wake();
});

onScreen((next, previous) => {
  size();
  if (next === "start") {
    plugged = true;
    root.dataset.toy = "in";
  }
  const [look, type] = document.querySelectorAll(".jack");
  look.disabled = type.disabled = done.includes(next) && !(next === "lost" && later);
  look.dataset.do = next === "live" ? "hold" : "none";
  type.dataset.do = next === "look" ? "blocked" : "live";
  type.setAttribute("aria-disabled", String(next === "look"));
  grab.hidden = !grabbable();
  root.dataset.when = later ? "later" : "now";
  if (!rope.length || !(work.includes(next) && work.includes(previous))) lay();
  else measure();
  wake();
});

addEventListener("themechange", () => rope.length && draw());
function refit() {
  size();
  lay();
  wake();
}

boot();
new ResizeObserver(() => requestAnimationFrame(refit)).observe(app);
document.fonts.ready.then(() => requestAnimationFrame(refit));
