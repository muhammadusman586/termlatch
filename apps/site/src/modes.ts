import { Rope } from "./rope.js";
import type { Point, Pull } from "./rope.js";
import { one, slim, spot } from "./stage.js";
import type { Part, Wake } from "./stage.js";
import { draggable, drawRope, place, under } from "./tools.js";

type Mode = "look" | "type";

const SLACK = 1.03;
const REFUSED = "Nothing was sent. This one only looks.";
const UNKNOWN = "This shell is pretend. Try ls or whoami.";
const answers = new Map([
  ["ls", "notes.txt  package.json  queue.ts  test"],
  ["whoami", "you"],
  ["pwd", "/Users/you/code/harbor"],
]);

export function createModes(wake: Wake): Part {
  const section = one(".modes");
  const words: Record<Mode, HTMLElement> = {
    look: one('[data-mode="look"]', section),
    type: one('[data-mode="type"]', section),
  };
  const modes: Mode[] = ["look", "type"];
  const bar = one(".bar");
  const input = one<HTMLInputElement>("#try");
  const out = one(".bar output");
  const grab = one(".grab-modes");
  const rope = new Rope();
  let mode: Mode = "look";
  let held: Point | undefined;
  let taken: Point = { x: 0, y: 0 };

  const seat = (name: Mode) => under(spot(one(".port", words[name])));

  function pull(): Pull {
    const floor = spot(bar).top;
    const drop = seat("look").y + (slim() ? 74 : 120);
    return {
      from: { x: -60, y: Math.min(drop, floor - 60, spot(section).bottom) },
      goal: held ?? seat(mode),
      held: Boolean(held),
      weight: slim() ? 0.1 : 0.16,
    };
  }

  function set(next: Mode): void {
    mode = next;
    section.dataset.mode = next;
    for (const name of modes) {
      words[name].setAttribute("aria-pressed", String(name === next));
    }
    out.textContent = "";
    rope.measure(pull().from, seat(mode), SLACK);
    wake();
  }

  function refuse(): void {
    out.textContent = REFUSED;
    bar.getAnimations().forEach((moving) => moving.cancel());
    bar.classList.remove("no");
    void bar.offsetWidth;
    bar.classList.add("no");
  }

  function run(text: string): void {
    if (mode === "look") return refuse();
    const line = text.trim();
    input.value = "";
    if (line) out.textContent = answers.get(line) ?? UNKNOWN;
  }

  for (const name of modes) words[name].addEventListener("click", () => set(name));
  input.addEventListener("beforeinput", (event) => {
    if (mode !== "look") return;
    event.preventDefault();
    refuse();
  });
  one("form", bar).addEventListener("submit", (event) => {
    event.preventDefault();
    run(input.value);
  });
  bar.addEventListener("click", ({ target }) => {
    if (!(target instanceof Element)) return;
    const command = target.closest<HTMLElement>("[data-type]")?.dataset.type;
    if (command) run(command);
  });
  draggable(grab, {
    ready: () => true,
    begin: () => (taken = { ...rope.end }),
    move: (by) => {
      held = { x: taken.x + by.x, y: taken.y + by.y };
      wake();
    },
    end: () => {
      const at = held;
      held = undefined;
      if (!at) return set(mode === "look" ? "type" : "look");
      const far = (name: Mode) => Math.hypot(at.x - seat(name).x, at.y - seat(name).y);
      set(far("look") < far("type") ? "look" : "type");
    },
  });
  section.dataset.mode = mode;

  return {
    areas: [section],
    layout: () => rope.settle(pull(), seat(mode), SLACK),
    step: (times) => rope.step(pull(), times),
    draw(pen, view) {
      drawRope(pen, rope, { seat: seat(mode), held }, view);
      place(grab, rope.end, view.width);
    },
  };
}
