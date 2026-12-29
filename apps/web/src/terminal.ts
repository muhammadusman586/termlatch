import { MAX_COLS, MAX_ROWS } from "@termlatch/protocol";
import { FitAddon } from "@xterm/addon-fit";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { Terminal, type ITheme } from "@xterm/xterm";
import { scrollByFinger } from "./drag.js";
import { controlled, letters, sequence, type Key } from "./keys.js";
import { dark, narrow } from "./media.js";
import type { Screen, Size } from "./session.js";
import { createSticky } from "./sticky.js";

export type Use = "type" | "hold" | "view" | "wait" | "done";

export type TerminalView = Screen & {
  open(): void;
  use(next: Use): void;
  focus(): void;
  press(key: Key): boolean;
  toggleControl(): void;
  dropControl(): void;
  closeKeyboard(): void;
  fit(): Size | undefined;
  scrollPages(count: number): void;
  dispose(): void;
};

const FAMILY = '"Termlatch Mono"';
const LARGEST = 20;
const colours: ITheme = {
  foreground: "#ece6fb",
  cursorAccent: "#1f0a02",
  selectionBackground: "#5a4391",
  selectionForeground: "#ffffff",
  black: "#3a2a5e",
  red: "#ff9a8a",
  green: "#86e3b1",
  yellow: "#ffd479",
  blue: "#9cc2ff",
  magenta: "#d3b6ff",
  cyan: "#83dff0",
  white: "#ece6fb",
  brightBlack: "#a695cf",
  brightRed: "#ffb8ac",
  brightGreen: "#adf0cb",
  brightYellow: "#ffe3a6",
  brightBlue: "#bdd7ff",
  brightMagenta: "#e4d2ff",
  brightCyan: "#aeecf7",
  brightWhite: "#ffffff",
};

const smallest = () => (narrow.matches ? 13 : 14.5);
const theme = (use: Use): ITheme => ({
  ...colours,
  background: dark.matches ? "#160b2a" : "#20123a",
  cursor: use === "type" ? "#ff4d1f" : "#a695cf",
});

export async function loadFonts(): Promise<void> {
  await Promise.allSettled(
    [400, 700].map((weight) => document.fonts.load(`${weight} 14.5px ${FAMILY}`)),
  );
}

export function createTerminal(
  parent: HTMLElement,
  onInput: (data: Uint8Array) => void,
  onControl: (on: boolean) => void = () => {},
): TerminalView {
  const encoder = new TextEncoder();
  const fitAddon = new FitAddon();
  const listeners = new AbortController();
  let use: Use = "view";
  const terminal = new Terminal({
    allowProposedApi: true,
    altClickMovesCursor: false,
    cursorInactiveStyle: "outline",
    disableStdin: true,
    fontFamily: `${FAMILY}, Menlo, monospace`,
    fontSize: smallest(),
    lineHeight: 1.2,
    minimumContrastRatio: 4.5,
    scrollback: 5000,
    theme: theme(use),
  });

  terminal.loadAddon(fitAddon);
  terminal.loadAddon(new Unicode11Addon());
  terminal.unicode.activeVersion = "11";
  terminal.onData((data) => onInput(encoder.encode(data)));
  terminal.onBinary((data) => onInput(Uint8Array.from(data, (c) => c.charCodeAt(0))));
  terminal.onResize(() => use === "view" && enlarge());
  terminal.onWriteParsed(() => use === "done" && showCursor());
  terminal.attachCustomKeyEventHandler(() => use === "type");

  const { signal } = listeners;
  const application = () => terminal.modes.applicationCursorKeysMode;
  const send = (data: string) => terminal.input(data, true);
  const sticky = createSticky({
    parent,
    field: () => terminal.textarea,
    named: (key) => sequence(key, { control: true, application: application() }),
    send,
    onChange: onControl,
    signal,
  });

  function applyUse(): void {
    sticky.set(false);
    terminal.options.disableStdin = ["view", "wait", "done"].includes(use);
    terminal.options.altClickMovesCursor = use === "type";
    terminal.options.theme = theme(use);
    const { textarea } = terminal;
    if (!textarea) return;
    if (use !== "type") textarea.blur();
    textarea.disabled = use !== "type";
    if (use === "type") terminal.focus();
    if (use === "wait" || use === "done") showCursor();
    else parent.scrollTop = 0;
  }

  function part(selector: string): HTMLElement | undefined {
    return terminal.element?.querySelector<HTMLElement>(selector) ?? undefined;
  }

  function enlarge(): void {
    const screen = part(".xterm-screen");
    if (!screen) return;
    const style = getComputedStyle(terminal.element!);
    const width =
      parent.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const height =
      parent.clientHeight -
      parseFloat(style.paddingTop) -
      parseFloat(style.paddingBottom);
    for (let size = LARGEST; size >= smallest(); size -= 0.5) {
      terminal.options.fontSize = size;
      if (screen.offsetWidth <= width && screen.offsetHeight <= height) return;
    }
    terminal.options.fontSize = smallest();
  }

  function showCursor(): void {
    const screen = part(".xterm-screen");
    if (!screen) return;
    const line = screen.offsetHeight / terminal.rows;
    const style = getComputedStyle(terminal.element!);
    const bottom =
      parseFloat(style.paddingTop) +
      (terminal.buffer.active.cursorY + 1) * line +
      parseFloat(style.paddingBottom);
    parent.scrollTop = bottom - parent.clientHeight;
  }

  function finger(far: number): number {
    const screen = part(".xterm-screen");
    if (!screen) return far;
    const before = parent.scrollTop;
    parent.scrollTop += far;
    const line = screen.offsetHeight / terminal.rows;
    const lines = Math.trunc((far - parent.scrollTop + before) / line);
    if (lines) terminal.scrollLines(lines);
    return far - parent.scrollTop + before - lines * line;
  }

  function sendsInput(event: Event): boolean {
    if (terminal.modes.mouseTrackingMode !== "none") return true;
    return event.type === "wheel" && terminal.buffer.active.type === "alternate";
  }

  scrollByFinger(parent, finger, signal);
  for (const type of ["mousedown", "mouseup", "mousemove", "wheel"]) {
    parent.addEventListener(
      type,
      (event) => {
        if (use === "hold" && sendsInput(event)) event.stopPropagation();
      },
      { capture: true, signal },
    );
  }
  dark.addEventListener("change", () => (terminal.options.theme = theme(use)), {
    signal,
  });

  return {
    write: (data, done) => terminal.write(data, done),
    resize: ({ cols, rows }) => terminal.resize(cols, rows),
    open: () => {
      if (terminal.element) return;
      terminal.open(parent);
      terminal.textarea?.setAttribute(
        "aria-description",
        "Press Control Shift L to leave the terminal.",
      );
      terminal.focus();
      applyUse();
    },
    use: (next) => {
      use = next;
      applyUse();
    },
    focus: () => terminal.focus(),
    press: (key) => {
      if (use !== "type") return false;
      const letter = sticky.take() ? letters.get(key) : undefined;
      const plain = sequence(key, { control: false, application: application() });
      send((letter && controlled(letter)) ?? plain);
      return true;
    },
    toggleControl: () => use === "type" && sticky.toggle(),
    dropControl: () => sticky.set(false),
    closeKeyboard: () => terminal.textarea?.blur(),
    fit: () => {
      if (use === "view") enlarge();
      if (use === "wait" || use === "done") showCursor();
      if (use !== "type" && use !== "hold") return undefined;
      if (terminal.options.fontSize !== smallest()) {
        terminal.options.fontSize = smallest();
      }
      const size = fitAddon.proposeDimensions();
      if (!size) return undefined;
      return { cols: Math.min(size.cols, MAX_COLS), rows: Math.min(size.rows, MAX_ROWS) };
    },
    scrollPages: (count) => terminal.scrollPages(count),
    dispose: () => {
      sticky.set(false);
      listeners.abort();
      terminal.dispose();
    },
  };
}
