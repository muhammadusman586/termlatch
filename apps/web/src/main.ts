import { firstInvite, takeInvite } from "./invite.js";
import "./no-eval.js";
import "@xterm/xterm/css/xterm.css";
import "./style.css";
import { describe } from "./describe.js";
import { Session, type State } from "./session.js";
import { createTerminal, type TerminalView } from "./terminal.js";
import { webSocket } from "./websocket.js";

const RESIZE_DELAY_MS = 100;

const title = document.querySelector<HTMLElement>("#title")!;
const detail = document.querySelector<HTMLElement>("#detail")!;
const notice = document.querySelector<HTMLElement>("#notice")!;
const container = document.querySelector<HTMLElement>("#terminal")!;

let session: Session | undefined;
let terminal: TerminalView | undefined;
let resizeTimer: ReturnType<typeof setTimeout> | undefined;

function show(state: State | { name: "no-invite" }): void {
  const text = describe(state);
  title.textContent = text.title;
  detail.textContent = text.detail;
  document.title = `${text.title} - Termlatch`;
}

function fit(): void {
  const size = terminal?.fit();
  if (size) session?.resize(size);
}

function start(invite: string): void {
  terminal?.dispose();
  container.hidden = true;
  notice.hidden = true;

  const view = createTerminal(container, (data) => session?.type(data));
  terminal = view;
  session = new Session({
    connect: webSocket(`ws://${location.host}/terminal`),
    invite,
    screen: view,
    onState: (state) => {
      show(state);
      const typing = state.name === "connected" && state.mode === "type";
      if (state.name === "connected") {
        container.hidden = false;
        container.dataset.mode = state.mode;
        view.open();
        if (typing) fit();
      }
      view.setTyping(typing);
    },
    onGap: () => {
      notice.textContent = "Too much output to keep, so a reload cannot bring it back.";
      notice.hidden = false;
    },
  });
}

function begin(invite: string | undefined): void {
  if (invite) start(invite);
  else show({ name: "no-invite" });
}

new ResizeObserver(() => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(fit, RESIZE_DELAY_MS);
}).observe(container);

addEventListener("hashchange", () => {
  const invite = takeInvite();
  if (invite && !session?.live) start(invite);
});

begin(firstInvite);
