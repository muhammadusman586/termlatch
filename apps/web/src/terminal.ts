import { MAX_COLS, MAX_ROWS } from "@termlatch/protocol";
import { FitAddon } from "@xterm/addon-fit";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { Terminal } from "@xterm/xterm";
import type { Screen, Size } from "./session.js";

export type TerminalView = Screen & {
  open(): void;
  setTyping(on: boolean): void;
  fit(): Size | undefined;
  dispose(): void;
};

export function createTerminal(
  parent: HTMLElement,
  onInput: (data: Uint8Array) => void,
): TerminalView {
  const encoder = new TextEncoder();
  const fitAddon = new FitAddon();
  const terminal = new Terminal({
    allowProposedApi: true,
    disableStdin: true,
    fontFamily: "Menlo, Consolas, monospace",
    fontSize: 14,
    scrollback: 5000,
  });

  terminal.loadAddon(fitAddon);
  terminal.loadAddon(new Unicode11Addon());
  terminal.unicode.activeVersion = "11";
  terminal.onData((data) => onInput(encoder.encode(data)));
  terminal.onBinary((data) => onInput(Uint8Array.from(data, (c) => c.charCodeAt(0))));

  return {
    write: (data, done) => terminal.write(data, done),
    resize: ({ cols, rows }) => terminal.resize(cols, rows),
    open: () => {
      if (!terminal.element) terminal.open(parent);
    },
    setTyping: (on) => {
      terminal.options.disableStdin = !on;
      if (on) terminal.focus();
    },
    fit: () => {
      const size = fitAddon.proposeDimensions();
      if (!size) return undefined;
      return { cols: Math.min(size.cols, MAX_COLS), rows: Math.min(size.rows, MAX_ROWS) };
    },
    dispose: () => terminal.dispose(),
  };
}
