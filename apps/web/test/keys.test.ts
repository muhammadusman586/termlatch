import { expect, it } from "vitest";
import { controlled, sequence } from "../src/keys.js";

it.each([
  ["Escape", "\u001b", "\u001b", "\u001b", "\u001b"],
  ["Tab", "\t", "\t", "\t", "\t"],
  ["ArrowUp", "\u001b[A", "\u001bOA", "\u001b[1;5A", "\u001b[1;5A"],
  ["ArrowDown", "\u001b[B", "\u001bOB", "\u001b[1;5B", "\u001b[1;5B"],
  ["ArrowRight", "\u001b[C", "\u001bOC", "\u001b[1;5C", "\u001b[1;5C"],
  ["ArrowLeft", "\u001b[D", "\u001bOD", "\u001b[1;5D", "\u001b[1;5D"],
])("sends %s in every mode", (key, normal, application, control, both) => {
  expect(sequence(key, { control: false, application: false })).toBe(normal);
  expect(sequence(key, { control: false, application: true })).toBe(application);
  expect(sequence(key, { control: true, application: false })).toBe(control);
  expect(sequence(key, { control: true, application: true })).toBe(both);
});

it("has no sequence for other keys", () => {
  for (const key of ["Enter", "Backspace", "a", "constructor"]) {
    expect(sequence(key, { control: true, application: false })).toBeUndefined();
  }
});

it("turns every letter into its control code", () => {
  for (let code = 1; code <= 26; code += 1) {
    const letter = String.fromCharCode(code + 64);
    expect(controlled(letter)).toBe(String.fromCharCode(code));
    expect(controlled(letter.toLowerCase())).toBe(String.fromCharCode(code));
  }
});

it.each([
  ["@", 0],
  [" ", 0],
  ["2", 0],
  ["[", 27],
  ["3", 27],
  ["\\", 28],
  ["4", 28],
  ["]", 29],
  ["5", 29],
  ["^", 30],
  ["6", 30],
  ["_", 31],
  ["7", 31],
  ["/", 31],
  ["?", 127],
  ["8", 127],
])("turns %s into control code %i", (key, code) => {
  expect(controlled(key)).toBe(String.fromCharCode(code));
});

it.each(["", "1", "9", "0", "é", "か", "`", "{", "~", "ab", "\n", "constructor"])(
  "has no control code for %j",
  (text) => expect(controlled(text)).toBeUndefined(),
);
