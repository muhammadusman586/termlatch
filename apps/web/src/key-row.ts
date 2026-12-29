import { letters, type Key } from "./keys.js";
import { touch } from "./media.js";
import type { View } from "./viewport.js";

type Parts = {
  row: HTMLElement;
  terminal: HTMLElement;
  view: View;
  press(key: Key): boolean;
  toggleControl(): void;
  dropControl(): void;
  openKeyboard(): void;
  closeKeyboard(): void;
};

export type KeyRow = {
  show(on: boolean): void;
  enable(on: boolean): void;
  control(on: boolean): void;
  measure(): void;
  release(): void;
};

const REPEAT_DELAY_MS = 400;
const REPEAT_MS = 70;
const CLICK_MS = 1000;
const SHOWN_MS = 90;
const real = ["Escape", "Tab", "Control", "Alt", "Meta"];

export function createKeyRow(parts: Parts): KeyRow {
  const { row, terminal, view, press, toggleControl, dropControl } = parts;
  const buttons = [...row.querySelectorAll("button")];
  const named = (name: string) => buttons.find(({ dataset }) => dataset.key === name)!;
  const control = named("Control");
  const board = named("board");
  const down = new Map<number, HTMLButtonElement>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let held: number | undefined;
  let touched = -CLICK_MS;
  let armed = false;
  let typing = false;
  let realKeyboard = false;

  const buttonOf = ({ target }: Event) =>
    target instanceof Element ? target.closest("button") : null;

  function release(): void {
    clearTimeout(timer);
    held = undefined;
  }

  function repeat(key: Key): void {
    if (press(key)) timer = setTimeout(() => repeat(key), REPEAT_MS);
    else release();
  }

  function act(button: HTMLButtonElement, pointer?: number): void {
    release();
    if (button === control) return toggleControl();
    const key = button.dataset.key as Key;
    const once = armed || pointer === undefined || !letters.has(key);
    if (!press(key) || once) return;
    held = pointer;
    timer = setTimeout(() => repeat(key), REPEAT_DELAY_MS);
  }

  function lift({ pointerId, timeStamp }: PointerEvent): void {
    const button = down.get(pointerId);
    if (!button) return;
    if (pointerId === held) release();
    touched = timeStamp;
    down.delete(pointerId);
    setTimeout(() => {
      if (![...down.values()].includes(button)) button.classList.remove("down");
    }, SHOWN_MS);
  }

  function measure(): void {
    if (view.keyboard) realKeyboard = false;
    row.hidden = !typing || !touch.matches || realKeyboard;
    board.setAttribute("aria-label", view.keyboard ? "Hide keyboard" : "Show keyboard");
    board.toggleAttribute("data-open", view.keyboard);
    if (!row.hidden) return;
    release();
    dropControl();
  }

  row.addEventListener(
    "touchstart",
    (event) => {
      if (buttonOf(event) !== board) event.preventDefault();
    },
    { passive: false },
  );
  row.addEventListener("mousedown", (event) => event.preventDefault());
  row.addEventListener("contextmenu", (event) => event.preventDefault());
  row.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    const button = buttonOf(event);
    if (!button || button.disabled || event.button !== 0) return;
    down.set(event.pointerId, button);
    button.classList.add("down");
    if (button === board) return;
    touched = event.timeStamp;
    act(button, event.pointerId);
  });
  row.addEventListener("click", (event) => {
    const button = buttonOf(event);
    if (button === board) {
      if (view.keyboard) parts.closeKeyboard();
      else parts.openKeyboard();
    } else if (button && event.timeStamp - touched >= CLICK_MS) act(button);
  });
  addEventListener("pointerup", lift);
  addEventListener("pointercancel", lift);
  addEventListener("blur", release);
  addEventListener(
    "keydown",
    ({ isTrusted, key }) => {
      if (!isTrusted || view.keyboard || !real.includes(key)) return;
      realKeyboard = true;
      measure();
    },
    { capture: true },
  );
  document.addEventListener("visibilitychange", () => {
    release();
    if (document.hidden) dropControl();
  });
  terminal.addEventListener("focusout", release);
  touch.addEventListener("change", measure);

  return {
    show: (on) => {
      release();
      typing = on;
      measure();
    },
    enable: (on) => {
      release();
      if (!on) dropControl();
      for (const button of buttons) button.disabled = !on;
    },
    control: (on) => {
      armed = on;
      control.setAttribute("aria-pressed", String(on));
      row.toggleAttribute("data-control", on);
      for (const button of buttons) {
        const letter = letters.get(button.dataset.key as Key);
        if (!letter) continue;
        button.setAttribute("aria-label", on ? `Control ${letter}` : button.title);
      }
    },
    measure,
    release,
  };
}
