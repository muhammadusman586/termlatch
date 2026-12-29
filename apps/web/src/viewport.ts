import { touch } from "./media.js";

const KEYBOARD = 150;
const SHORT = 460;
const SIDEWAYS = 560;

export type View = { readonly keyboard: boolean };

export function followViewport(root: HTMLElement, onKeyboard: () => void): View {
  const seen = window.visualViewport;
  let keyboard = false;

  function measure(): void {
    const full = root.clientHeight;
    const tall = Math.min(full, seen ? seen.height * seen.scale : full);
    const was = keyboard;
    keyboard = touch.matches && full - tall > KEYBOARD;
    const tight = touch.matches && (keyboard || tall <= SHORT);
    if (touch.matches) {
      root.style.setProperty("--tall", `${tall}px`);
      root.style.setProperty("--top", `${keyboard ? seen!.pageTop : 0}px`);
    } else {
      root.style.removeProperty("--tall");
      root.style.removeProperty("--top");
    }
    root.toggleAttribute("data-touch", touch.matches);
    root.toggleAttribute("data-tight", tight);
    root.toggleAttribute("data-sideways", tight && root.clientWidth >= SIDEWAYS);
    if (keyboard !== was) onKeyboard();
  }

  seen?.addEventListener("resize", measure);
  seen?.addEventListener("scroll", measure);
  addEventListener("scroll", measure);
  addEventListener("resize", measure);
  touch.addEventListener("change", measure);
  measure();
  return {
    get keyboard() {
      return keyboard;
    },
  };
}
