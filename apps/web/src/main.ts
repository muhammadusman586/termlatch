import { firstLink, takeLink, type Link } from "./link.js";
import "@xterm/xterm/css/xterm.css";
import "./style.css";
import { createCord, type PortName } from "./cord.js";
import { describe, type PageState, type Scene } from "./describe.js";
import { narrow } from "./media.js";
import { Pairing } from "./pairing.js";
import { Session, type Refusal } from "./session.js";
import { createTerminal, loadFonts, type TerminalView, type Use } from "./terminal.js";

const RESIZE_DELAY_MS = 100;
const CONNECTING_DELAY_MS = 300;
const NOTE_MS = 4000;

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
  busy: [
    "On your Mac",
    "Press Ctrl+C, then run the command again. Never type digits you cannot see on your own screen.",
  ],
};
const refusals: Record<Refusal, string> = {
  "too-big": "That paste was too big, so nothing was sent.",
  busy: "That was not sent, because an earlier paste is still going.",
};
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

let state: PageState = { name: "connecting" };
let holding = false;
let session: Session | Pairing | undefined;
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
  lookButton.disabled = typeButton.disabled = done;
  lookButton.setAttribute("aria-pressed", String(looking()));
  typeButton.setAttribute("aria-pressed", String(scene === "typing"));
  typeButton.setAttribute("aria-disabled", String(scene === "looking"));
  get("end").hidden = done;
  get("port-wait").classList.toggle("shut", !openPorts.includes(scene));
  get("port-look").classList.toggle("shut", done);
  get("port-type").classList.toggle("shut", done || scene === "looking");

  hideNote();
  ask(false);
  status.textContent = spoken() + showDigits();
  if (use) terminal?.use(use);
  cord.show(scene);
}

function ask(on: boolean): void {
  if (on === asking()) return;
  const { mood: word } = describe(state, holding);
  root.toggleAttribute("data-asking", on);
  askButton.hidden = on;
  get("asked").hidden = !on;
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

function plug(port: PortName): void {
  if (state.name !== "connected") return;
  if (state.mode === "view") {
    if (port === "type") refuse();
    return;
  }
  const hold = port === "look";
  if (hold !== holding) {
    holding = hold;
    show();
  } else if (!hold) terminal?.focus();
}

function fit(): void {
  const size = terminal?.fit();
  if (size) session?.resize(size);
}

function start(link: Link): void {
  terminal?.dispose();
  const view = createTerminal(container, (data) => session?.type(data));
  terminal = view;
  state = { name: link.kind === "pairing" ? "reaching" : "connecting" };
  connectingTimer = setTimeout(show, CONNECTING_DELAY_MS);
  const options = {
    screen: view,
    onState: (next: PageState) => {
      state = next;
      if (next.name === "revoked") {
        view.dispose();
        terminal = undefined;
      }
      if (next.name !== "connected" || next.mode === "view") holding = false;
      show();
      if (next.name !== "connected") return;
      void fonts.then(() => {
        if (terminal !== view) return;
        view.open();
        fit();
      });
    },
    onGap: () => {},
    onRefused: (refusal: Refusal) => tell(refusals[refusal]),
  };
  session =
    link.kind === "pairing"
      ? new Pairing({ ...options, connect: link.connect })
      : new Session({ ...options, connect: link.connect, invite: link.invite });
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
    if (!looking()) return;
    event.preventDefault();
    event.stopPropagation();
    refuse();
  },
  { capture: true },
);

new ResizeObserver(() => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(fit, RESIZE_DELAY_MS);
}).observe(container);

addEventListener("hashchange", () => {
  const link = takeLink(session?.live);
  if (link) start(link);
});

if (firstLink) start(firstLink);
else {
  state = { name: "no-invite" };
  show();
}
