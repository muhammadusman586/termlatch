import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sequence } from "../src/keys.js";
import { createSticky, type Sticky } from "../src/sticky.js";

class Field extends EventTarget {
  value = "";
}

let field: Field;
let sticky: Sticky;
let sent: string[];
let on: boolean;
let listening: AbortController;

beforeEach(() => {
  vi.stubGlobal("CompositionEvent", Event);
  field = new Field();
  sent = [];
  on = false;
  listening = new AbortController();
  sticky = createSticky({
    parent: field as unknown as HTMLElement,
    field: () => field as unknown as HTMLTextAreaElement,
    named: (key) => sequence(key, { control: true, application: false }),
    send: (data) => sent.push(data),
    onChange: (next) => (on = next),
    signal: listening.signal,
  });
});

afterEach(() => {
  listening.abort();
  vi.unstubAllGlobals();
});

function fire(type: string, more: object = {}, cancelable = true): Event {
  const event = Object.assign(new Event(type, { cancelable }), more);
  field.dispatchEvent(event);
  return event;
}
const key = (name: string, more: object = {}) =>
  fire("keydown", { key: name, keyCode: 0, ...more });

function compose(text: string): void {
  fire("beforeinput", { inputType: "insertCompositionText", data: text }, false);
  field.value = text;
  fire("input", { inputType: "insertCompositionText", data: text }, false);
}

it.each([
  ["c", "\u0003"],
  ["d", "\u0004"],
  ["z", "\u001a"],
  ["l", "\f"],
  ["[", "\u001b"],
  ["ArrowLeft", "\u001b[1;5D"],
  ["Tab", "\t"],
])("works for one %s key", (name, data) => {
  sticky.toggle();
  expect(on).toBe(true);
  expect(key(name).defaultPrevented).toBe(true);
  expect([sent, on]).toEqual([[data], false]);
  expect(key(name).defaultPrevented).toBe(false);
  expect(sent).toEqual([data]);
});

it("can be cancelled", () => {
  sticky.toggle();
  sticky.toggle();
  expect(on).toBe(false);
  expect(key("c").defaultPrevented).toBe(false);
  expect(sticky.take()).toBe(false);
  expect(sent).toEqual([]);
});

it("is taken once by the key row", () => {
  sticky.toggle();
  expect([sticky.take(), on, sticky.take()]).toEqual([true, false, false]);
});

it("waits through keys that type nothing", () => {
  sticky.toggle();
  for (const name of ["Shift", "CapsLock", "Dead", "Process", "Unidentified"]) key(name);
  key("c", { keyCode: 229 });
  key("c", { isComposing: true });
  expect([sent, on]).toEqual([[], true]);
  key("C");
  expect([sent, on]).toEqual([["\u0003"], false]);
});

it.each([
  ["Enter", {}],
  ["Backspace", {}],
  ["é", {}],
  ["c", { ctrlKey: true }],
  ["v", { metaKey: true }],
])("leaves %s %o to the terminal and lets go", (name, more) => {
  sticky.toggle();
  expect(key(name, more).defaultPrevented).toBe(false);
  expect([sent, on]).toEqual([[], false]);
});

it("reads keyboards that only report input", () => {
  sticky.toggle();
  key("Unidentified", { keyCode: 229 });
  const event = fire("beforeinput", { inputType: "insertText", data: "c" });
  expect(event.defaultPrevented).toBe(true);
  expect([sent, on]).toEqual([["\u0003"], false]);
});

it("reads input that cannot be prevented", () => {
  sticky.toggle();
  fire("beforeinput", { inputType: "insertText", data: "c" }, false);
  field.value = "c";
  fire("input", { inputType: "insertText", data: "c" }, false);
  expect([sent, on, field.value]).toEqual([["\u0003"], false, ""]);
});

it("reads the first letter of a composition and ends it", () => {
  const ends = vi.fn();
  field.addEventListener("compositionend", ends);
  sticky.toggle();
  fire("compositionstart");
  compose("c");
  expect([sent, on, field.value]).toEqual([["\u0003"], false, ""]);
  expect(ends).toHaveBeenCalledOnce();
});

it.each([true, false])("sends a half-typed word before a key, control %s", (control) => {
  field.value = "cd ";
  fire("compositionstart");
  compose("cd Doc");
  if (control) sticky.toggle();
  else sticky.take();
  expect([sent, field.value]).toEqual([["Doc"], ""]);
  if (control) key("c");
  expect(sent).toEqual(control ? ["Doc", "\u0003"] : ["Doc"]);
});

it("does not turn a suggested word or a paste into control keys", () => {
  sticky.toggle();
  const event = fire("beforeinput", { inputType: "insertText", data: "cat" });
  expect(event.defaultPrevented).toBe(false);
  field.value = "cat";
  fire("input", { inputType: "insertText", data: "cat" }, false);
  expect([sent, on, field.value]).toEqual([[], false, "cat"]);
  sticky.toggle();
  fire("paste");
  expect([sent, on]).toEqual([[], false]);
});
