import type { Key } from "./keys.js";

type Parts = {
  row: HTMLElement;
  terminal: HTMLElement;
  press(key: Key, again: boolean): boolean;
  toggleControl(): void;
};

export type KeyRow = {
  show(on: boolean): void;
  enable(on: boolean): void;
  control(on: boolean): void;
  release(): void;
};

const REPEAT_DELAY_MS = 400;
const REPEAT_MS = 60;
const CLICK_MS = 1000;

export function createKeyRow({ row, terminal, press, toggleControl }: Parts): KeyRow {
  const buttons = [...row.querySelectorAll("button")];
  const control = buttons.find((button) => button.dataset.key === "Control")!;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let held: number | undefined;
  let touched = -CLICK_MS;

  const buttonOf = ({ target }: Event) =>
    target instanceof Element ? target.closest("button") : null;

  function release(): void {
    clearTimeout(timer);
    held = undefined;
  }

  function repeat(key: Key): void {
    if (press(key, true)) timer = setTimeout(() => repeat(key), REPEAT_MS);
    else release();
  }

  function act(button: HTMLButtonElement, pointer?: number): void {
    release();
    if (button === control) return toggleControl();
    const key = button.dataset.key as Key;
    if (!press(key, false) || pointer === undefined || !key.startsWith("Arrow")) return;
    held = pointer;
    timer = setTimeout(() => repeat(key), REPEAT_DELAY_MS);
  }

  function lift({ pointerId, timeStamp }: PointerEvent): void {
    if (pointerId === held) release();
    touched = timeStamp;
  }

  row.addEventListener("touchstart", (event) => event.preventDefault(), {
    passive: false,
  });
  row.addEventListener("mousedown", (event) => event.preventDefault());
  row.addEventListener("contextmenu", (event) => event.preventDefault());
  row.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    const button = buttonOf(event);
    if (!button || button.disabled || event.button !== 0) return;
    touched = event.timeStamp;
    act(button, event.pointerId);
  });
  row.addEventListener("click", (event) => {
    const button = buttonOf(event);
    if (button && event.timeStamp - touched >= CLICK_MS) act(button);
  });
  addEventListener("pointerup", lift);
  addEventListener("pointercancel", lift);
  addEventListener("blur", release);
  document.addEventListener("visibilitychange", release);
  terminal.addEventListener("focusout", release);

  return {
    show: (on) => {
      release();
      row.hidden = !on;
    },
    enable: (on) => {
      release();
      for (const button of buttons) button.disabled = !on;
    },
    control: (on) => control.setAttribute("aria-pressed", String(on)),
    release,
  };
}
