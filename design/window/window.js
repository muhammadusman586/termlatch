import {
  all,
  ask,
  boot,
  calm,
  compact,
  current,
  go,
  one,
  onScreen,
  phone,
} from "../shared/core.js";

const scene = one(".scene");
const blind = one(".blind");
const pull = one(".pull");
const glass = { left: 764, right: 809, a: 400, b: 410.5, c: 556.5, d: 561 };
const stops = { live: 0.1, look: 0.55, wait: 1, start: 0, lost: 0, ended: 0 };
let drop = 0;
let aim = 0;
let moving;
let camera;

function view(screen) {
  const app = one(".app");
  const w = app.clientWidth;
  const h = app.clientHeight;
  const bar = phone ? 47 : 0;
  if (compact() || w <= 760) {
    return {
      start: { s: 0.95, x: w * 0.6, y: bar + h * 0.2 },
      wait: { s: 1.5, x: w * 0.5, y: bar + h * 0.2 },
      live: { s: 0.55, x: 42, y: bar + 40 },
      ended: { s: 0.95, x: w * 0.6, y: h * 0.42 },
    }[screen === "look" || screen === "lost" ? "live" : screen];
  }
  const cover = Math.max(w / 1600, h / 1022);
  return {
    start: { s: cover * 1.32, x: w * 0.71, y: h * 0.42 },
    wait: { s: Math.max(cover * 2.3, 1.9), x: w * 0.24, y: h * 0.5 },
    live: { s: 1.95, x: 104, y: 236 },
    ended: { s: cover * 1.12, x: w * 0.6, y: h * 0.45 },
  }[screen === "look" || screen === "lost" ? "live" : screen];
}

function place(screen = current()) {
  camera = view(screen);
  const { s, x, y } = camera;
  scene.style.transform = `translate(${x - 786 * s}px, ${y - 480 * s}px) scale(${s})`;
  hang();
}

function hang() {
  const { s, x, y } = camera;
  const slats = 17;
  const night = document.documentElement.dataset.theme === "dark";
  let shapes = "";
  for (let i = 0; i < slats * drop; i++) {
    const top = i / slats;
    const low = Math.min(drop, top + 0.9 / slats);
    const left = (t) => glass.a + (glass.c - glass.a) * t;
    const right = (t) => glass.b + (glass.d - glass.b) * t;
    const quad = (from, to) =>
      `M${glass.left} ${left(from)}L${glass.right} ${right(from)}V${right(to)}L${glass.left} ${left(to)}Z`;
    const edge = top + (low - top) * 0.28;
    shapes += `<path d="${quad(top, low)}" fill="${night ? "#5f7f7b" : "#a9c2c0"}"/>`;
    shapes += `<path d="${quad(top, edge)}" fill="${night ? "#a9c9c2" : "#e4f1ef"}"/>`;
  }
  blind.innerHTML = shapes;
  pull.style.left = `${x}px`;
  pull.style.top = `${y + (glass.b + (glass.d - glass.b) * drop - 480) * s}px`;
}

function settle(to) {
  aim = to;
  cancelAnimationFrame(moving);
  if (calm) {
    drop = to;
    return hang();
  }
  const step = () => {
    drop += (aim - drop) * 0.16;
    if (Math.abs(aim - drop) < 0.003) drop = aim;
    else moving = requestAnimationFrame(step);
    hang();
  };
  step();
}

function label(screen) {
  const at = screen === "look" ? 1 : 0;
  pull.setAttribute("aria-valuenow", at);
  pull.setAttribute("aria-valuetext", at ? "Looking only" : "Typing");
}

pull.addEventListener("pointerdown", (event) => {
  pull.setPointerCapture(event.pointerId);
  cancelAnimationFrame(moving);
  const from = event.clientY;
  const start = drop;
  const move = (next) => {
    const long = (glass.d - glass.b) * camera.s;
    drop = Math.min(1, Math.max(0.04, start + (next.clientY - from) / long));
    hang();
  };
  const end = () => {
    pull.removeEventListener("pointermove", move);
    if (drop > 0.8) {
      settle(1);
      ask(true);
    } else go(drop > 0.32 ? "look" : "live");
  };
  pull.addEventListener("pointermove", move);
  pull.addEventListener("pointerup", end, { once: true });
  pull.addEventListener("pointercancel", end, { once: true });
});

pull.addEventListener("keydown", (event) => {
  if (event.key === "ArrowUp") go("live");
  if (event.key !== "ArrowDown") return;
  if (current() === "look") ask(true);
  else go("look");
});

for (const stay of all('[data-do="stay"]')) {
  stay.addEventListener("click", () => settle(stops[current()]));
}

onScreen((next, previous) => {
  place(next);
  label(next);
  if (previous === "start" && next === "wait") drop = 0;
  settle(stops[next]);
});

addEventListener("themechange", () => camera && hang());
addEventListener("resize", () => place());
boot();
