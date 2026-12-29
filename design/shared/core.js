import { grid, narrow, replies, wide } from "./sample.js";

export const root = document.documentElement;
const query = new URLSearchParams(location.search);
export const still = query.has("still");
export const phone = query.get("device") === "phone";
export const calm = still || matchMedia("(prefers-reduced-motion: reduce)").matches;
export const compact = () => innerWidth < 640;

const screens = [
  "start",
  "connecting",
  "wait",
  "denied",
  "refused",
  "nolink",
  "live",
  "held",
  "look",
  "ended",
  "left",
  "lost",
  "reach",
  "code",
  "choose",
  "failed",
  "busy",
  "revoked",
];
const open = ["live", "held", "look"];
const real = root.hasAttribute("data-real");
export const later = query.get("when") === "later";
const spoken = {
  start: "Start page",
  wait: "Waiting for a yes on your Mac",
  live: "Connected. What you type goes to your Mac",
  look: "Connected, looking only. Nothing you type goes to your Mac",
  lost: "Connection lost",
  ended: real ? "The shell ended" : "Disconnected",
  connecting: "Reaching your Mac",
  denied: "Your Mac said no",
  refused: "This link no longer works",
  nolink: "The link is missing",
  held: "Looking only. Nothing you type is sent",
  left: "You disconnected",
  reach: "Reaching your Mac",
  code: "Type the four digits on your Mac",
  choose: "The digits match. Your Mac is asking view or type",
  failed: "It did not plug in. Run the command again on your Mac",
  busy: "This link is taken by another device or tab",
  revoked: "Your Mac pulled the plug. This screen was cleared",
};
const listeners = [];
const clock = { wait: 281, lost: 48 };
let screen = "start";
let before = "live";

export const current = () => screen;
export const onScreen = (listener) => listeners.push(listener);
export const all = (selector, from = document) => [...from.querySelectorAll(selector)];
export const one = (selector, from = document) => from.querySelector(selector);
export const minutes = (left) =>
  `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
export const waitLeft = () => clock.wait;

function show(key, value) {
  for (const node of all(`[data-bind="${key}"]`)) node.textContent = value;
}

function say(text) {
  const live = one("#say");
  if (live) live.textContent = text;
}

export function ask(on) {
  root.toggleAttribute("data-asking", on);
  for (const node of all("[data-asked]")) node.hidden = !on;
  for (const node of all("[data-unasked]")) node.hidden = on;
  if (!on) return;
  say("Disconnect? You need a new link to come back");
  one("[data-asked] [data-do=leave]")?.focus();
}

export function go(next) {
  if (!screens.includes(next)) return;
  const previous = screen;
  if (next === "lost" && open.includes(screen)) before = screen;
  screen = next;
  root.dataset.screen = next;
  root.removeAttribute("data-retrying");
  for (const node of all("[data-on]")) {
    const { on, when } = node.dataset;
    const timely = !when || (when === "later") === later;
    node.hidden = !timely || !on.split(" ").includes(next);
  }
  for (const node of all("[data-mode]")) {
    node.setAttribute(
      "aria-pressed",
      String(node.dataset.mode.split(" ").includes(next)),
    );
  }
  if (next === "wait") clock.wait = 281;
  if (next === "lost") clock.lost = 48;
  ask(false);
  tick(0);
  say(spoken[next]);
  terminal?.sync();
  for (const listener of listeners) listener(next, previous);
}

function tick(step) {
  if (screen === "wait" && !real) {
    clock.wait = Math.max(0, clock.wait - step);
    show("wait-left", minutes(clock.wait));
    if (clock.wait === 0) go("ended");
  }
  if (screen === "lost" && (later || !real)) {
    clock.lost = Math.max(0, clock.lost - step);
    show("lost-left", String(clock.lost));
    if (clock.lost === 0) go("ended");
  }
}

if (!still) setInterval(() => tick(1), 1000);

function retry() {
  root.dataset.retrying = "";
  say("Trying to reconnect");
  setTimeout(() => screen === "lost" && go(before), calm ? 0 : 900);
}

async function copy(button) {
  try {
    await navigator.clipboard.writeText("termlatch");
    button.dataset.copied = "";
    say("Copied");
    setTimeout(() => button.removeAttribute("data-copied"), 1600);
  } catch {
    say("Copying is blocked. Type termlatch instead");
  }
}

function theme(next) {
  root.dataset.theme = next;
  for (const node of all("[data-theme-name]")) {
    node.textContent = next === "dark" ? "Light" : "Dark";
  }
  dispatchEvent(new Event("themechange"));
}

const deeds = {
  wait: () => go("wait"),
  live: () => go("live"),
  look: () => go("look"),
  lost: () => go("lost"),
  start: () => go("start"),
  hold: () => go("held"),
  blocked: () => terminal.refuse(),
  deny: () => go(real ? "denied" : "ended"),
  ask: () => ask(true),
  stay: () => {
    ask(false);
    terminal?.focus();
  },
  leave: () => go(real ? "left" : "ended"),
  retry,
  copy,
  theme: () => theme(root.dataset.theme === "dark" ? "light" : "dark"),
};

document.addEventListener("click", (event) => {
  const button = event.target.closest("[data-do]");
  if (!button) return;
  deeds[button.dataset.do]?.(button);
  if (["live", "look"].includes(button.dataset.do) && !button.closest(".mac")) return;
  if (button.closest(".mac")) terminal?.focus();
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && root.hasAttribute("data-asking")) {
    event.preventDefault();
    event.stopPropagation();
    deeds.stay();
    return;
  }
  if (screen !== "wait" || event.metaKey || event.ctrlKey) return;
  if (event.key === "t") go("live");
  if (event.key === "v") go("look");
});

function paint(text) {
  const line = document.createElement("div");
  line.className = "line";
  for (const part of text.split(/(«\w\|[^»]*»)/)) {
    const match = part.match(/^«(\w)\|([^»]*)»$/);
    if (!match) {
      line.append(part);
      continue;
    }
    const span = document.createElement("span");
    span.className = `t-${match[1]}`;
    span.textContent = match[2];
    line.append(span);
  }
  if (!text) line.append("\u200b");
  return line;
}

class Terminal {
  constructor(host) {
    this.host = host;
    this.narrow = compact();
    this.prompt = this.narrow
      ? "harbor «m|retry-queue» % "
      : "~/code/harbor «m|retry-queue» % ";
    this.input = "";
    this.at = 0;
    this.history = ["git status", "pnpm test"];
    this.back = this.history.length;
    this.ctrl = false;
    host.tabIndex = 0;
    host.setAttribute("role", "textbox");
    host.setAttribute("aria-multiline", "true");
    host.setAttribute("aria-label", "Terminal on your Mac");
    this.log = document.createElement("div");
    this.log.className = "log";
    host.append(this.log);
    for (const line of this.narrow ? narrow : wide) this.log.append(paint(line));
    this.last = document.createElement("div");
    this.log.append(this.last);
    this.input = "pnpm test";
    this.at = this.input.length;
    this.draw();
    host.addEventListener("keydown", (event) => this.press(event));
    this.top = parseFloat(getComputedStyle(host).paddingTop);
    host.style.paddingTop = "0";
    new ResizeObserver(() => requestAnimationFrame(() => this.fit())).observe(host);
    host.addEventListener("paste", (event) => {
      event.preventDefault();
      this.type(event.clipboardData.getData("text").replace(/\s+/g, " "));
    });
  }

  focus() {
    if (!still) this.host.focus({ preventScroll: true });
  }

  sync() {
    this.host.setAttribute("aria-readonly", String(screen !== "live"));
    if (real) this.fixed(screen === "look");
    this.end();
  }

  fixed(on) {
    if (on === this.host.hasAttribute("data-grid")) return;
    this.host.toggleAttribute("data-grid", on);
    if (!on) return this.host.style.removeProperty("font-size");
    this.prompt = "~/code/harbor «m|retry-queue» % ";
    this.log.replaceChildren(...grid.map(paint), this.last);
    this.draw();
    this.fit();
  }

  fit() {
    if (this.host.hasAttribute("data-grid")) return this.fill();
    const style = getComputedStyle(this.host);
    const room = this.host.offsetHeight - this.top - parseFloat(style.paddingBottom);
    if (room <= 0) return;
    const spare = room % parseFloat(style.lineHeight);
    this.host.style.borderTop = `${this.top + spare}px solid transparent`;
    this.end();
  }

  fill() {
    const { host, top } = this;
    host.style.borderTop = `${top}px solid transparent`;
    host.style.fontSize = "";
    const style = getComputedStyle(host);
    const across = (host.clientWidth - 2 * parseFloat(style.paddingLeft)) / (80 * 0.586);
    const down = (host.offsetHeight - 2 * top) / (24 * 1.31);
    const best = Math.floor(Math.min(20, across, down) * 2) / 2;
    host.style.fontSize = `${Math.max(parseFloat(style.fontSize), best)}px`;
  }

  end() {
    this.host.scrollTop = this.host.scrollHeight;
  }

  draw() {
    const line = paint(this.prompt);
    const cursor = document.createElement("span");
    cursor.className = "cursor";
    cursor.textContent = this.input[this.at] ?? " ";
    line.append(this.input.slice(0, this.at), cursor, this.input.slice(this.at + 1));
    this.last.replaceWith(line);
    this.last = line;
    this.end();
  }

  print(lines) {
    for (const line of lines) this.last.before(paint(line));
  }

  commit(suffix = "") {
    const line = paint(this.prompt);
    line.append(this.input + suffix);
    this.last.before(line);
  }

  refuse() {
    root.removeAttribute("data-refused");
    requestAnimationFrame(() => root.setAttribute("data-refused", ""));
    clearTimeout(this.calming);
    this.calming = setTimeout(() => root.removeAttribute("data-refused"), 4000);
    say(
      screen === "look"
        ? "Your Mac allowed looking only. Nothing was sent"
        : "Looking only. Nothing was sent",
    );
  }

  type(text) {
    if (screen !== "live") return this.refuse();
    this.input = this.input.slice(0, this.at) + text + this.input.slice(this.at);
    this.at += text.length;
    this.draw();
  }

  recall(step) {
    this.back = Math.min(this.history.length, Math.max(0, this.back + step));
    this.input = this.history[this.back] ?? "";
    this.at = this.input.length;
  }

  run() {
    const command = this.input.trim();
    this.commit();
    this.input = "";
    this.at = 0;
    if (command) this.history.push(command);
    this.back = this.history.length;
    if (command === "clear") {
      for (const line of [...this.log.children]) if (line !== this.last) line.remove();
    } else if (command === "date") {
      this.print([new Date().toString().slice(0, 24)]);
    } else if (command.startsWith("echo ")) {
      this.print([command.slice(5)]);
    } else if (command) {
      const known = Object.hasOwn(replies, command) ? replies[command] : undefined;
      this.print(known ?? [`zsh: command not found: ${command.split(" ")[0]}`]);
    }
  }

  control(key) {
    if (key === "c") {
      this.commit("^C");
      this.input = "";
      this.at = 0;
    }
    if (key === "u") {
      this.input = this.input.slice(this.at);
      this.at = 0;
    }
    if (key === "a") this.at = 0;
    if (key === "e") this.at = this.input.length;
    if (key === "l") {
      for (const line of [...this.log.children]) if (line !== this.last) line.remove();
    }
  }

  key(name, ctrl = false) {
    if (screen !== "live") return this.refuse();
    if (ctrl || this.ctrl) {
      this.hold(false);
      this.control(name.toLowerCase());
    } else if (name === "Enter") this.run();
    else if (name === "Backspace" && this.at > 0) {
      this.input = this.input.slice(0, this.at - 1) + this.input.slice(this.at);
      this.at--;
    } else if (name === "ArrowLeft") this.at = Math.max(0, this.at - 1);
    else if (name === "ArrowRight") this.at = Math.min(this.input.length, this.at + 1);
    else if (name === "ArrowUp") this.recall(-1);
    else if (name === "ArrowDown") this.recall(1);
    else if (name === "Tab") {
      const match = [...Object.keys(replies), "clear", "date"].find(
        (word) => this.input && word.startsWith(this.input),
      );
      if (match) this.input = match;
      this.at = this.input.length;
    } else if (name.length === 1) return this.type(name);
    this.draw();
  }

  hold(on) {
    this.ctrl = on;
    for (const node of all('[data-key="Control"]'))
      node.setAttribute("aria-pressed", String(on));
  }

  press(event) {
    if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === "l") {
      event.preventDefault();
      one("[data-controls] button:not(:disabled)")?.focus();
      return;
    }
    if (event.metaKey || event.altKey) return;
    if (root.hasAttribute("data-asking") || !open.includes(screen)) return;
    const { key } = event;
    if (screen !== "live" && key.length > 1 && key !== "Enter") return;
    const handled =
      key.length === 1 ||
      ["Enter", "Backspace", "Tab", "Escape"].includes(key) ||
      key.startsWith("Arrow");
    if (!handled || (key === "Tab" && event.shiftKey)) return;
    event.preventDefault();
    this.key(key, event.ctrlKey);
  }
}

export let terminal;

const layouts = {
  letters: ["qwertyuiop", "asdfghjkl", "zxcvbnm"],
  signs: ["1234567890", '-/:;()$&@"', ".,?!'|~"],
};

function keyboard() {
  const board = one(".kb-keys");
  let layout = "letters";
  let upper = false;
  const cap = (label, key, kind = "") =>
    `<button type="button" tabindex="-1" class="kb ${kind}" data-cap="${key === '"' ? "&quot;" : key}">${label}</button>`;
  const draw = () => {
    const rows = layouts[layout].map((row) =>
      [...row]
        .map((char) => {
          const key = upper ? char.toUpperCase() : char;
          return cap(key, key);
        })
        .join(""),
    );
    board.innerHTML =
      `<div>${rows[0]}</div><div class="kb-mid">${rows[1]}</div>` +
      `<div>${cap("⇧", "Shift", "kb-side")}${rows[2]}${cap("⌫", "Backspace", "kb-side")}</div>` +
      `<div>${cap(layout === "letters" ? "123" : "ABC", "Layout", "kb-wide")}${cap("space", " ", "kb-space")}${cap("return", "Enter", "kb-wide")}</div>`;
  };
  draw();
  board.addEventListener("pointerdown", (event) => {
    const button = event.target.closest("[data-cap]");
    if (!button) return;
    event.preventDefault();
    const key = button.dataset.cap;
    if (key === "Shift") upper = !upper;
    else if (key === "Layout") layout = layout === "letters" ? "signs" : "letters";
    else {
      terminal.key(key);
      if (!upper) return;
      upper = false;
    }
    draw();
  });
}

function frame() {
  document.body.insertAdjacentHTML(
    "afterbegin",
    `<div class="ph-status" aria-hidden="true"><span>11:06</span><i></i></div>`,
  );
  document.body.insertAdjacentHTML(
    "beforeend",
    `<div class="ph-foot" aria-hidden="true"><div class="ph-address">termlatch.example</div><div class="kb-keys"></div><div class="ph-home"></div></div>`,
  );
  keyboard();
}

export function boot() {
  document.body.insertAdjacentHTML(
    "beforeend",
    `<p id="say" class="unseen" role="status"></p>`,
  );
  if (phone) {
    root.dataset.device = "phone";
    frame();
  }
  if (still) root.dataset.still = "";
  if (calm) root.dataset.calm = "";
  terminal = new Terminal(one(".term"));
  for (const button of all("[data-key]")) {
    button.addEventListener("pointerdown", (event) => event.preventDefault());
    button.addEventListener("click", () => {
      const key = button.dataset.key;
      if (key === "Control") terminal.hold(!terminal.ctrl);
      else terminal.key(key);
    });
  }
  const system = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  const wanted = query.get("theme");
  theme(["dark", "light"].includes(wanted) ? wanted : system);
  go(screens.includes(query.get("screen")) ? query.get("screen") : "start");
  if (query.has("ask")) ask(true);
  if (query.has("gap")) root.dataset.gap = "";
  if (query.has("note")) root.dataset.refused = "";
  document.fonts.ready.then(() => {
    terminal.end();
    root.dataset.ready = "";
  });
}
