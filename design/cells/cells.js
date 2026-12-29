import { all, boot, calm, current, one, onScreen, waitLeft } from "../shared/core.js";

const matrix = await (await fetch("code.json")).json();
const side = matrix.length;
const cells = [];
matrix.forEach((row, y) =>
  [...row].forEach((dark, x) => dark === "1" && cells.push({ x, y })),
);

const eye = ({ x, y }) => {
  const inside = (ox, oy) => x >= ox + 2 && x <= ox + 4 && y >= oy + 2 && y <= oy + 4;
  return inside(0, 0) || inside(side - 7, 0) || inside(0, side - 7);
};
const order = cells
  .filter((cell) => !eye(cell))
  .map((cell, i) => ({ ...cell, turn: (i * 7919) % 1009 }))
  .sort((a, b) => a.turn - b.turn);

function tint(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function visible(screen) {
  const share = screen === "wait" ? waitLeft() / 300 : 1;
  return [...cells.filter(eye), ...order.slice(0, Math.ceil(order.length * share))];
}

function draw() {
  const screen = current();
  const canvas = one(`.${screen} .code`);
  if (!canvas) return;
  const pixel = Math.max(4, Math.round((canvas.clientWidth * devicePixelRatio) / side));
  canvas.width = canvas.height = pixel * side;
  const pen = canvas.getContext("2d");
  const ink = tint("--ink");
  const mark = tint("--mark");
  if (screen === "wait") {
    pen.fillStyle = tint("--shade");
    for (const { x, y } of cells) pen.fillRect(x * pixel, y * pixel, pixel, pixel);
  }
  for (const cell of visible(screen)) {
    pen.fillStyle = eye(cell) ? mark : ink;
    pen.fillRect(cell.x * pixel, cell.y * pixel, pixel, pixel);
  }
}

function letters() {
  const base = one(".app").getBoundingClientRect();
  const frame = one(".term").getBoundingClientRect();
  const spots = [];
  for (const line of all(".term .line")) {
    const box = line.getBoundingClientRect();
    if (box.bottom < frame.top || box.top > frame.bottom) continue;
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    while (walker.nextNode()) {
      const { data } = walker.currentNode;
      for (let i = 0; i < data.length; i += 2) {
        if (!data[i].trim()) continue;
        range.setStart(walker.currentNode, i);
        range.setEnd(walker.currentNode, i + 1);
        const spot = range.getBoundingClientRect();
        spots.push({
          x: spot.left - base.left,
          y: spot.top - base.top,
          w: spot.width,
          h: spot.height,
        });
      }
    }
  }
  return spots;
}

function fly(from) {
  const app = one(".app");
  const sheet = one(".flight");
  const term = one(".term");
  const ratio = Math.min(2, devicePixelRatio);
  sheet.width = app.clientWidth * ratio;
  sheet.height = app.clientHeight * ratio;
  const pen = sheet.getContext("2d");
  pen.scale(ratio, ratio);
  const targets = letters();
  if (!targets.length) return;
  const unit = from.width / side;
  const flock = cells.map((cell, i) => ({
    x: from.x + cell.x * unit,
    y: from.y + cell.y * unit,
    to: targets[Math.floor((i / cells.length) * targets.length)],
    late: (cell.x + cell.y) / (side * 2),
    colour: eye(cell) ? tint("--mark") : tint("--ink"),
  }));
  const began = performance.now();
  const long = 900;
  term.style.opacity = "0";
  const step = (now) => {
    const time = Math.min(1, (now - began) / long);
    pen.clearRect(0, 0, app.clientWidth, app.clientHeight);
    pen.globalAlpha = time > 0.8 ? (1 - time) / 0.2 : 1;
    term.style.opacity = time > 0.68 ? String((time - 0.68) / 0.32) : "0";
    for (const { x, y, to, late, colour } of flock) {
      const own = Math.max(0, Math.min(1, (time - late * 0.35) / 0.5));
      const ease = own < 0.5 ? 4 * own ** 3 : 1 - (-2 * own + 2) ** 3 / 2;
      const mix = (a, b) => a + (b - a) * ease;
      pen.fillStyle = colour;
      pen.fillRect(
        mix(x, to.x),
        mix(y, to.y + to.h * 0.2),
        mix(unit, to.w),
        mix(unit, to.h * 0.6),
      );
    }
    if (time < 1) requestAnimationFrame(step);
    else {
      pen.clearRect(0, 0, app.clientWidth, app.clientHeight);
      term.style.opacity = "";
    }
  };
  requestAnimationFrame(step);
}

let last;
onScreen((next, previous) => {
  if (previous === "wait" && (next === "live" || next === "look") && last && !calm)
    fly(last);
  draw();
  remember();
});

function remember() {
  const canvas = one(`.${current()} .code`);
  if (!canvas) return;
  const base = one(".app").getBoundingClientRect();
  const box = canvas.getBoundingClientRect();
  last = { x: box.left - base.left, y: box.top - base.top, width: box.width };
}

addEventListener("themechange", draw);
function refit() {
  draw();
  remember();
}

new ResizeObserver(() => requestAnimationFrame(refit)).observe(one(".app"));
if (!calm) setInterval(() => current() === "wait" && draw(), 1000);
boot();
