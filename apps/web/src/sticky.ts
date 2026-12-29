import { controlled } from "./keys.js";

type Parts = {
  parent: HTMLElement;
  field(): HTMLTextAreaElement | undefined;
  named(key: string): string | undefined;
  send(data: string): void;
  onChange(on: boolean): void;
  signal: AbortSignal;
};

export type Sticky = { set(on: boolean): void; toggle(): void; take(): boolean };

const waits = ["Shift", "CapsLock", "Dead", "Process", "Unidentified"];

export function createSticky(parts: Parts): Sticky {
  const { parent, field, named, send, onChange, signal } = parts;
  let on = false;
  let composing = false;
  let start = 0;

  function set(next: boolean): void {
    if (next === on) return;
    on = next;
    onChange(on);
  }

  function empty(): void {
    const area = field();
    if (!area) return;
    area.value = "";
    if (!composing) return;
    composing = false;
    area.dispatchEvent(new CompositionEvent("compositionend"));
  }

  function settle(): void {
    if (!composing) return;
    const text = field()?.value.slice(start);
    empty();
    if (text) send(text);
  }

  function spend(event: Event, data: string): void {
    event.preventDefault();
    event.stopPropagation();
    set(false);
    send(data);
  }

  function listen<T extends keyof HTMLElementEventMap>(
    type: T,
    act: (event: HTMLElementEventMap[T]) => void,
  ): void {
    parent.addEventListener(
      type,
      (event) => {
        if (event.target === field()) act(event);
      },
      { capture: true, signal },
    );
  }

  listen("compositionstart", () => {
    composing = true;
    start = field()!.value.length;
  });
  listen("compositionend", () => (composing = false));
  listen("paste", () => set(false));
  listen("keydown", (event) => {
    if (!on || event.isComposing || event.keyCode === 229) return;
    if (waits.includes(event.key)) return;
    const pressed = event.ctrlKey || event.altKey || event.metaKey;
    const data = pressed ? undefined : (named(event.key) ?? controlled(event.key));
    if (data === undefined) set(false);
    else spend(event, data);
  });
  listen("beforeinput", (event) => {
    if (!on || !event.cancelable || event.inputType !== "insertText") return;
    const data = controlled(event.data ?? "");
    if (data !== undefined) spend(event, data);
  });
  listen("input", (event) => {
    const text = field()!.value;
    if (!on || !text) return;
    const data = controlled(text);
    if (data === undefined) return set(false);
    empty();
    spend(event, data);
  });

  return {
    set,
    toggle: () => {
      settle();
      if (!on) empty();
      set(!on);
    },
    take: () => {
      settle();
      const taken = on;
      set(false);
      return taken;
    },
  };
}
