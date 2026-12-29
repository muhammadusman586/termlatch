import { Rope } from "./rope.js";
import type { Point, Pull } from "./rope.js";
import { calm, one, slim, spot } from "./stage.js";
import type { Part, Wake } from "./stage.js";
import { draggable, drawRope, place, size, under } from "./tools.js";

const TOTAL = 900;
const START = 418;
const FAR_ENOUGH = 95;

export function createPull(wake: Wake): Part {
  const section = one(".out");
  const port = one(".out .port");
  const count = one(".count");
  const mood = one(".out .mood");
  const text = one(".out .says");
  const key = one<HTMLButtonElement>(".out .cap");
  const again = one(".again");
  const grab = one(".grab-out");
  const ground = one(".ground");
  const rope = new Rope();
  let on = true;
  let done = START;
  let seen = false;
  let held: Point | undefined;
  let taken: Point = { x: 0, y: 0 };

  const seat = () => under(spot(port));
  const floor = () => spot(ground).bottom - 34 * size();

  function pull(): Pull {
    const at = seat();
    return {
      from: { x: -60, y: at.y + (floor() - at.y) * 0.5 },
      goal: held ?? (on ? at : undefined),
      held: Boolean(held),
      weight: on ? 0.18 : 0.55,
      floor: on ? undefined : floor(),
    };
  }

  function show(): void {
    count.textContent = `${done} of ${TOTAL}`;
  }

  function set(next: boolean): void {
    const inside = document.activeElement === key || document.activeElement === again;
    on = next;
    section.toggleAttribute("data-cut", !on);
    key.disabled = !on;
    again.hidden = on;
    mood.textContent = on ? "Typing" : "Cut off";
    text.textContent = on
      ? "Stop the command on your Mac and the other device is cut off."
      : "Cut off. Run the command again for a new link.";
    if (on) done = START;
    show();
    if (inside) (on ? key : again).focus({ preventScroll: true });
    wake(260);
  }

  key.addEventListener("click", () => set(false));
  again.addEventListener("click", () => set(true));
  draggable(grab, {
    ready: () => on,
    begin: () => (taken = { ...rope.end }),
    move: (by) => {
      held = { x: taken.x + by.x, y: taken.y + by.y };
      wake();
    },
    end: () => {
      const at = held;
      held = undefined;
      const { x, y } = seat();
      if (at && Math.hypot(at.x - x, at.y - y) > FAR_ENOUGH) set(false);
      else wake();
    },
  });
  new IntersectionObserver((entries) => {
    seen = entries.at(-1)!.isIntersecting;
  }).observe(section);
  setInterval(() => {
    if (!on || !seen || calm() || document.hidden) return;
    done = done >= TOTAL ? 1 : done + 1;
    show();
  }, 140);
  show();

  return {
    areas: [section],
    layout: () => rope.settle(pull(), seat(), slim() ? 1.02 : 1.04),
    step: (times) => rope.step(pull(), times),
    draw(pen, view) {
      const state = on ? { seat: seat(), held } : { held, flat: !held };
      drawRope(pen, rope, state, view);
      place(grab, rope.end, view.width);
    },
  };
}
