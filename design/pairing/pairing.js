import { link, qr } from "./qr.js";
import * as texts from "./texts.js";

const one = (name) => document.querySelector(name);
const screen = one("#screen");
const frame = one("iframe");
const buttons = Object.fromEntries(
  [...document.querySelectorAll("[data-do]")].map((node) => [node.dataset.do, node]),
);
const columns = 80;
const free = 34;
let theme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
let step = "link";
let stranger = false;
let expected = "";
let minute;
let soon;

function line(text = "", more = "") {
  const node = document.createElement("div");
  node.className = `line ${more}`;
  node.textContent = text;
  return node;
}

function drawQr() {
  const canvas = document.createElement("canvas");
  const size = 8;
  canvas.width = qr[0].length * size;
  canvas.height = (qr.length + 1) * size;
  const pen = canvas.getContext("2d");
  pen.fillStyle = "#fff";
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.fillStyle = "#000";
  qr.forEach((row, y) =>
    [...row].forEach((on, x) => {
      if (on === "1") pen.fillRect(x * size, y * size, size, size);
    }),
  );
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "Sample QR code");
  return canvas;
}

function invite() {
  const box = document.createElement("div");
  box.className = "invite";
  box.append(drawQr(), ...texts.beside.map((text) => line(text)));
  box.append(line(texts.linkLabel, "label"), line(link.slice(0, free), "last"));
  return [box, line(link.slice(free))];
}

function print(lines) {
  screen.append(...lines.map((text) => (typeof text === "string" ? line(text) : text)));
  screen.scrollTop = screen.scrollHeight;
}

function ask(lines, limit, label) {
  const last = line(lines.at(-1));
  const input = document.createElement("input");
  input.maxLength = limit;
  input.autocomplete = "off";
  input.spellcheck = false;
  input.setAttribute("aria-label", label);
  last.append(input);
  print([...lines.slice(0, -1), last]);
  input.focus({ preventScroll: true });
}

function settle() {
  const input = one("#screen input");
  if (input) input.replaceWith(input.value);
}

function phone(message) {
  if (!frame.hidden) frame.contentWindow.postMessage(message, location.origin);
}

function set(next) {
  step = next;
  buttons.stop.disabled = next === "over";
  buttons.wait.disabled = !["code", "choose"].includes(next);
  buttons.stranger.disabled = next !== "link";
}

function finish(lines, show) {
  clearTimeout(minute);
  clearTimeout(soon);
  settle();
  print(lines);
  set("over");
  if (show && !stranger) phone({ screen: show });
}

function question() {
  set("code");
  minute = setTimeout(() => finish(texts.refused.time, "failed"), 60000);
  ask(texts.code, 4, "Code");
}

function begin() {
  clearTimeout(minute);
  clearTimeout(soon);
  stranger = false;
  expected = String(crypto.getRandomValues(new Uint32Array(1))[0] % 10000).padStart(
    4,
    "0",
  );
  screen.replaceChildren();
  print(invite());
  screen.scrollTop = 0;
  frame.onload = null;
  frame.hidden = true;
  frame.src = "about:blank";
  buttons.open.hidden = false;
  set("link");
}

function open() {
  const taken = step !== "link";
  const over = step === "over";
  const query = new URLSearchParams({
    screen: "reach",
    device: "phone",
    pair: "",
    theme,
  });
  frame.src = `../cord/?${query}`;
  frame.hidden = false;
  buttons.open.hidden = true;
  if (!taken) set("reach");
  frame.onload = () => {
    soon = setTimeout(() => {
      if (over || step === "over") return phone({ screen: "failed" });
      if (taken) return phone({ screen: "busy" });
      phone({ digits: expected, screen: "code" });
      question();
    }, 1200);
  };
}

function stop() {
  if (step === "over") return;
  const on = step === "on";
  settle();
  print(["^C"]);
  finish(on ? texts.revoked : texts.stopped, on ? "revoked" : "failed");
}

function answer(value) {
  settle();
  if (step === "code") {
    if (stranger || value !== expected) return finish(texts.refused.code, "failed");
    set("choose");
    phone({ screen: "choose" });
    return ask(texts.choose, 5, "Answer, view or type");
  }
  if (value !== "view" && value !== "type") return finish(texts.refused.answer, "failed");
  clearTimeout(minute);
  print(texts.connected[value]);
  set("on");
  phone({ screen: value === "type" ? "live" : "look" });
}

const deeds = {
  open,
  stop,
  again: begin,
  wait: () => finish(texts.refused.time, "failed"),
  stranger: () => {
    stranger = true;
    question();
  },
};

document.addEventListener("click", ({ target }) => {
  const button = target.closest("button");
  if (button?.dataset.do) deeds[button.dataset.do]();
  if (button?.dataset.theme) paint(button.dataset.theme);
});

one(".mac").addEventListener("keydown", (event) => {
  if (event.ctrlKey && event.key.toLowerCase() === "c") {
    event.preventDefault();
    stop();
  } else if (event.key === "Enter" && event.target.matches("input")) {
    event.preventDefault();
    answer(event.target.value.trim());
    if (step === "on" || step === "over") screen.focus({ preventScroll: true });
  }
});

screen.addEventListener("click", () =>
  one("#screen input")?.focus({ preventScroll: true }),
);

addEventListener("message", ({ origin, source, data }) => {
  if (origin !== location.origin || source !== frame.contentWindow || step !== "on")
    return;
  if (data.screen === "left") finish(texts.left);
  if (data.screen === "ended") finish(texts.ended);
});

function paint(next) {
  theme = next;
  document.documentElement.dataset.theme = next;
  for (const button of document.querySelectorAll("button[data-theme]")) {
    button.setAttribute("aria-pressed", String(button.dataset.theme === next));
  }
  phone({ theme: next });
}

const samples = [
  ["The phone's digits", texts.code],
  ["View or type", texts.choose],
  ["Connected, view", texts.connected.view],
  ["Connected, type", texts.connected.type],
  ["Refused: wrong digits", texts.refused.code],
  ["Refused: any other answer", texts.refused.answer],
  ["Refused: too slow", texts.refused.time],
  ["Refused: the phone left", texts.refused.gone],
  ["Revoked with Ctrl+C", texts.revoked],
  ["Stopped before anyone got in", texts.stopped],
  ["Link expired", texts.expired],
  ["The phone disconnected", texts.left],
  ["The shell ended", texts.ended],
];
for (const [name, lines] of samples) {
  const item = document.createElement("div");
  const title = Object.assign(document.createElement("h3"), { textContent: name });
  const box = document.createElement("div");
  box.className = "screen";
  box.tabIndex = 0;
  box.setAttribute("role", "group");
  box.setAttribute("aria-label", name);
  box.append(...lines.slice(1).map((text) => line(text)));
  item.append(title, box);
  one("#texts").append(item);
}

const wide = [
  ...Object.values(texts).flatMap((part) =>
    Array.isArray(part) ? part : Object.values(part),
  ),
]
  .flat()
  .filter((text) => typeof text === "string" && text.length > columns);
if (wide.length) console.error("Wider than 80 columns", wide);

const wanted = new URLSearchParams(location.search).get("theme");
paint(["light", "dark"].includes(wanted) ? wanted : theme);
begin();
