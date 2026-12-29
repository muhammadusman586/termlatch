import { firstLink, loopback, takeLink, type Link } from "./link.js";
import "@xterm/xterm/css/xterm.css";
import "./style.css";
import { createCord, type PortName } from "./cord.js";
import { describe, type PageState, type Scene } from "./describe.js";
import { createKeyRow } from "./key-row.js";
import { narrow } from "./media.js";
import { Pairing } from "./pairing.js";
import { expireKeys, RECOVERY_MS, savedTerminal, StoredRecovery } from "./recovery.js";
import { Session, type Refusal } from "./session.js";
import { createTerminal, loadFonts, type TerminalView, type Use } from "./terminal.js";
import { followViewport } from "./viewport.js";

const RESIZE_DELAY_MS = 100;
const CONNECTING_DELAY_MS = 300;
const NOTE_MS = 4000;
const LEAVING_MS = 3000;

const root = document.documentElement;
const get = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T;
const wait = get("wait");
const container = get("terminal");
const lookButton = get<HTMLButtonElement>("look");
const typeButton = get<HTMLButtonElement>("type");
const askButton = get<HTMLButtonElement>("ask");
const leaveButton = get<HTMLButtonElement>("leave");
const mood = get("mood");
const note = get("note");
const status = get("status");

const uses: Partial<Record<Scene, Use>> = {
  returning: "wait",
  typing: "type",
  holding: "hold",
  looking: "view",
  ended: "done",
  left: "done",
  lost: "done",
  revoked: "done",
};
const again = "Run the command again on your Mac, then open the new link.";
const nexts: Partial<Record<Scene, [title: string, text: string]>> = {
  missing: [
    "To open a terminal",
    "Run the command on your Mac, then open the link it prints.",
  ],
  gone: ["To start a new one", again],
  busy: [
    "On your Mac",
    "Press Ctrl+C, then run the command again. Never type digits you cannot see on your own screen.",
  ],
};
const refusals: Record<Refusal, string> = {
  "too-big": "That paste was too big, so nothing was sent.",
  busy: "That was not sent, because an earlier paste is still going.",
};
const fragileNote =
  "This terminal has printed a lot. Reloading the page would now lose it.";
const openPorts: Scene[] = ["waiting", "accepted", "busy"];
const asks: Scene[] = ["waiting", "code", "accepted"];
const fonts = loadFonts();
const cord = createCord({
  app: document.querySelector<HTMLElement>(".app")!,
  canvas: get<HTMLCanvasElement>("cord"),
  grab: get("grab"),
  ports: { wait: get("port-wait"), look: get("port-look"), type: get("port-type") },
  onDrop: (port) => (port ? plug(port) : ask(true)),
});

const view = followViewport(root, () => keys.measure());
const keys = createKeyRow({
  row: get("keys"),
  terminal: container,
  view,
  press: (key) => terminal?.press(key) ?? false,
  toggleControl: () => terminal?.toggleControl(),
  dropControl: () => terminal?.dropControl(),
  openKeyboard: () => {
    terminal?.closeKeyboard();
    terminal?.focus();
  },
  closeKeyboard: () => terminal?.closeKeyboard(),
});

let state: PageState = { name: "connecting" };
let holding = false;
let fragile = false;
let leaving = false;
let leavingTimer: ReturnType<typeof setTimeout> | undefined;
let session: Session | Pairing | undefined;
let recovery: StoredRecovery | undefined;
let terminal: TerminalView | undefined;
let resizeTimer: ReturnType<typeof setTimeout> | undefined;
let connectingTimer: ReturnType<typeof setTimeout> | undefined;
let noteTimer: ReturnType<typeof setTimeout> | undefined;

const scene = () => describe(state, holding).scene;
const looking = () => ["holding", "looking"].includes(scene());
const asking = () => root.hasAttribute("data-asking");

function spoken(): string {
  const { title, text } = describe(state, holding);
  return `${title.replace(/[^.]$/, "$&.")} ${text.join(" ")}`;
}

function showDigits(): string {
  const digits = state.name === "code" ? [...state.code] : [];
  const caps = get("caps");
  caps.replaceChildren(
    ...digits.map((digit) =>
      Object.assign(document.createElement("b"), { textContent: digit }),
    ),
  );
  if (!digits.length) {
    caps.removeAttribute("aria-label");
    return "";
  }
  const label = `Your digits: ${digits.join(" ")}`;
  caps.setAttribute("aria-label", label);
  return ` ${label}.`;
}

function show(): void {
  clearTimeout(connectingTimer);
  const { scene, title, text, mood: word } = describe(state, holding);
  const use = uses[scene];
  const done = use === "done";
  const returning = use === "wait";
  root.dataset.scene = scene;
  root.toggleAttribute("data-done", done);
  document.title = `${spoken()} - Termlatch`;

  wait.hidden = use !== undefined;
  get("work").hidden = use === undefined;
  get("headline").textContent = title;
  get("text").replaceChildren(
    ...text.map((line) =>
      Object.assign(document.createElement("p"), { textContent: line }),
    ),
  );
  get("card").hidden = scene === "connecting" || scene === "reaching";
  get("question").hidden = scene !== "waiting";
  get("digits").hidden = scene !== "code";
  get("choose").hidden = scene !== "accepted";
  get("next").hidden = asks.includes(scene);
  const [nextTitle, nextText] = nexts[scene] ?? ["To try again", again];
  get("next-title").textContent = nextTitle;
  get("next-text").textContent = nextText;

  get("panel").hidden = !done;
  get("panel-title").textContent = title;
  get("panel-text").textContent = text.join(" ");
  mood.textContent = word;
  lookButton.disabled = typeButton.disabled = done || returning;
  lookButton.setAttribute("aria-pressed", String(looking()));
  typeButton.setAttribute("aria-pressed", String(scene === "typing"));
  typeButton.setAttribute("aria-disabled", String(scene === "looking"));
  get("end").hidden = done || returning;
  get("fragile").hidden = done || !fragile;
  get("port-wait").classList.toggle("shut", !openPorts.includes(scene));
  get("port-look").classList.toggle("shut", done || returning);
  get("port-type").classList.toggle("shut", done || returning || scene === "looking");

  hideNote();
  ask(false);
  keys.show(use === "type");
  if (returning) {
    note.textContent = spoken();
    note.hidden = false;
  }
  if (use) terminal?.use(use);
  status.textContent = spoken() + showDigits();
  cord.show(scene);
}

function ask(on: boolean): void {
  if (on === asking()) return;
  const { mood: word } = describe(state, holding);
  root.toggleAttribute("data-asking", on);
  askButton.hidden = on;
  get("asked").hidden = !on;
  keys.enable(!on);
  mood.textContent = on && !narrow.matches ? "This stops the shell" : word;
  if (!on) return;
  status.textContent = "Disconnect? This stops the shell.";
  leaveButton.focus();
}

function stay(): void {
  ask(false);
  status.textContent = spoken();
  if (scene() === "typing") terminal?.focus();
  else askButton.focus();
}

function hideNote(): void {
  clearTimeout(noteTimer);
  note.hidden = true;
  mood.classList.remove("nudge");
}

function tell(text: string): void {
  hideNote();
  note.textContent = text;
  note.hidden = false;
  status.textContent = text;
  noteTimer = setTimeout(() => {
    hideNote();
    status.textContent = spoken();
  }, NOTE_MS);
}

function refuse(): void {
  tell(
    scene() === "looking"
      ? "Your Mac allowed looking only. Run the command again to choose typing."
      : "Nothing was sent. Plug into Type first.",
  );
  void mood.offsetWidth;
  mood.classList.add("nudge");
}

function setHolding(on: boolean): void {
  holding = on;
  if (recovery) recovery.look = on;
}

function plug(port: PortName): void {
  if (state.name !== "connected") return;
  if (state.mode === "view") {
    if (port === "type") refuse();
    return;
  }
  const hold = port === "look";
  if (hold !== holding) {
    setHolding(hold);
    show();
  } else if (!hold) terminal?.focus();
}

function fit(): void {
  const size = terminal?.fit();
  if (size) session?.resize(size);
}

function openTerminal(): void {
  const view = terminal;
  void fonts.then(() => {
    if (!view || terminal !== view) return;
    view.open();
    fit();
  });
}

function freshTerminal(): TerminalView {
  terminal?.dispose();
  const view = createTerminal(
    container,
    (data) => {
      if (terminal === view) session?.type(data);
    },
    (on) => {
      keys.control(on);
      status.textContent = on ? "Control is on for the next key." : "Control is off.";
    },
  );
  terminal = view;
  if (state.name === "returning" && root.dataset.scene === "returning") {
    view.use("wait");
    openTerminal();
  }
  return view;
}

function change(next: PageState): void {
  state = next;
  if (next.name === "revoked") {
    terminal?.dispose();
    terminal = undefined;
  }
  const keeps = next.name === "connected" && next.mode === "type";
  if (!keeps && next.name !== "returning") setHolding(false);
  show();
  if (next.name === "connected" || next.name === "returning") openTerminal();
}

function start(link: Link | StoredRecovery): void {
  fragile = false;
  const saved = link instanceof StoredRecovery;
  recovery = undefined;
  holding = saved && link.look;
  if (saved) state = { name: "returning" };
  else state = { name: link.kind === "pairing" ? "reaching" : "connecting" };
  connectingTimer = setTimeout(() => change(state), CONNECTING_DELAY_MS);
  const options = {
    screen: freshTerminal(),
    onState: change,
    onGap: () => {},
    onRefused: (refusal: Refusal) => {
      keys.release();
      tell(refusals[refusal]);
    },
  };
  if (!saved && link.kind === "pairing") {
    session = new Pairing({ ...options, connect: link.connect });
    return;
  }
  recovery = saved ? link : new StoredRecovery();
  session = new Session({
    ...options,
    ...(saved ? { connect: loopback() } : { connect: link.connect, invite: link.invite }),
    recovery,
    leaving: () => leaving,
    onFresh: freshTerminal,
    onReloadOff: () => {
      if (fragile) return;
      fragile = true;
      get("fragile").hidden = false;
      if (scene() !== "returning") tell(fragileNote);
    },
  });
  const expire = () => void expireKeys().catch(() => {});
  expire();
  setTimeout(expire, RECOVERY_MS + 1000);
}

lookButton.addEventListener("click", () => plug("look"));
typeButton.addEventListener("click", () => plug("type"));
askButton.addEventListener("click", () => ask(true));
leaveButton.addEventListener("click", () => session?.leave());
get("stay").addEventListener("click", stay);
wait.addEventListener("scroll", () => cord.wake());

addEventListener(
  "keydown",
  (event) => {
    const { key, target } = event;
    const stop = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    if (asking() && key === "Escape") {
      stop();
      return stay();
    }
    if (event.ctrlKey && event.shiftKey && key.toLowerCase() === "l") {
      stop();
      if (!lookButton.disabled) (asking() ? leaveButton : lookButton).focus();
      return;
    }
    if (scene() === "typing" || !uses[scene()] || event.metaKey || event.altKey) return;
    if (key === "PageUp" || key === "PageDown") {
      stop();
      return terminal?.scrollPages(key === "PageUp" ? -1 : 1);
    }
    const onButton = target instanceof Element && target.closest("button") !== null;
    if (onButton && (key === " " || key === "Enter")) return;
    if (scene() === "returning" && !event.ctrlKey) {
      if (key.length === 1 || ["Enter", "Backspace"].includes(key)) stop();
      return;
    }
    if (looking() && (key.length === 1 || ["Enter", "Backspace"].includes(key))) {
      stop();
      refuse();
    }
  },
  { capture: true },
);

addEventListener(
  "paste",
  (event) => {
    const returning = scene() === "returning";
    if (!looking() && !returning) return;
    event.preventDefault();
    event.stopPropagation();
    if (!returning) refuse();
  },
  { capture: true },
);

new ResizeObserver(() => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(fit, RESIZE_DELAY_MS);
}).observe(container);

function leave(on: boolean): void {
  clearTimeout(leavingTimer);
  leaving = on;
}

addEventListener("beforeunload", () => {
  leave(true);
  leavingTimer = setTimeout(() => leave(false), LEAVING_MS);
});
addEventListener("pagehide", () => leave(true));
addEventListener("pageshow", () => leave(false));

addEventListener("hashchange", () => {
  const link = takeLink(session?.live);
  if (link) start(link);
});

const first = firstLink ?? savedTerminal();
if (first) start(first);
else {
  state = { name: "no-invite" };
  show();
}
