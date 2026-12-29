export type Key = "Escape" | "Tab" | "ArrowUp" | "ArrowDown" | "ArrowRight" | "ArrowLeft";

type Modes = { control: boolean; application: boolean };

const plain = new Map([
  ["Escape", "\u001b"],
  ["Tab", "\t"],
]);
const arrows = new Map([
  ["ArrowUp", "A"],
  ["ArrowDown", "B"],
  ["ArrowRight", "C"],
  ["ArrowLeft", "D"],
]);
const extras = new Map([
  [" ", "\0"],
  ["2", "\0"],
  ["3", "\u001b"],
  ["4", "\u001c"],
  ["5", "\u001d"],
  ["6", "\u001e"],
  ["7", "\u001f"],
  ["8", "\u007f"],
  ["/", "\u001f"],
  ["?", "\u007f"],
]);

export const letters = new Map<Key, string>([
  ["ArrowLeft", "C"],
  ["ArrowDown", "Z"],
  ["ArrowUp", "R"],
  ["ArrowRight", "L"],
]);

export function sequence(key: Key, modes: Modes): string;
export function sequence(key: string, modes: Modes): string | undefined;
export function sequence(key: string, { control, application }: Modes) {
  const arrow = arrows.get(key);
  if (!arrow) return plain.get(key);
  if (control) return `\u001b[1;5${arrow}`;
  return `\u001b${application ? "O" : "["}${arrow}`;
}

export function controlled(text: string): string | undefined {
  if (/^[@-_a-z]$/.test(text)) return String.fromCharCode(text.charCodeAt(0) & 0x1f);
  return extras.get(text);
}
