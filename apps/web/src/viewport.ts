import { touch } from "./media.js";

export function followViewport(root: HTMLElement): void {
  const seen = window.visualViewport;
  if (!seen) return;
  const follow = () => {
    if (!touch.matches) {
      root.style.removeProperty("--seen-height");
      root.style.removeProperty("--seen-top");
      return;
    }
    if (Math.abs(seen.scale - 1) > 0.01) return;
    root.style.setProperty("--seen-height", `${seen.height}px`);
    root.style.setProperty("--seen-top", `${seen.pageTop}px`);
  };
  seen.addEventListener("resize", follow);
  seen.addEventListener("scroll", follow);
  addEventListener("scroll", follow);
  touch.addEventListener("change", follow);
  follow();
}
