import { drawPlug } from "./draw.js";
import type { CordLook } from "./draw.js";
import { Rope } from "./rope.js";
import type { Point, Pull } from "./rope.js";
import { calm, one, slim, spot } from "./stage.js";
import type { Part, Wake } from "./stage.js";
import { drawRope, size } from "./tools.js";

const RIGHT = "0472";
const SAYS = {
  start: "Type the four digits from the other device.",
  wrong:
    "That is not it. On a real Mac this link would now be finished. Here you can try again.",
  right: "They match. Now choose view or type.",
};

export function createHold(wake: Wake): Part {
  const section = one(".hold");
  const input = one<HTMLInputElement>("#code");
  const wells = [...section.querySelectorAll(".wells b")];
  const panel = one(".hold .panel");
  const status = one(".hold .says");
  const fill = one(".fill");
  const theirs = one(".slab .port");
  const mine = one(".panel .port");
  const rope = new Rope();
  let match = false;
  let filling = 0;

  const style = (): CordLook =>
    slim()
      ? { tube: 7, wide: 13, gap: 9.4, root: 34 }
      : { tube: 11, wide: 22, gap: 14.6, root: 56 };

  function seat() {
    const box = spot(mine);
    const off = 24 * size();
    return slim()
      ? { x: box.x, y: box.top - off, turn: Math.PI, lead: { x: 0, y: -1 } }
      : {
          x: box.right + off,
          y: (box.top + box.bottom) / 2,
          turn: -Math.PI / 2,
          lead: { x: 1, y: 0 },
        };
  }

  function pull(): Pull & { goal: Point } {
    const { x, y, lead } = seat();
    const box = spot(theirs);
    return {
      from: { x: x + lead.x * 24 * size(), y: y + lead.y * 24 * size() },
      lead,
      goal: { x: box.x, y: box.bottom + (match ? 40 : 82) * size() },
      weight: slim() ? 0.1 : 0.22,
    };
  }

  function show(): void {
    wells.forEach((well, i) => {
      well.textContent = input.value[i] ?? "";
      well.toggleAttribute("data-next", i === input.value.length);
    });
  }

  function check(): void {
    show();
    if (input.value.length < 4) {
      if (input.value) panel.dataset.state = "";
      return;
    }
    match = input.value === RIGHT;
    panel.dataset.state = match ? "right" : "wrong";
    status.textContent = SAYS[match ? "right" : "wrong"];
    section.toggleAttribute("data-match", match);
    if (match) {
      input.readOnly = true;
      fill.textContent = "Start over";
    } else {
      setTimeout(() => {
        if (match) return;
        input.value = "";
        show();
      }, 420);
    }
    wake();
  }

  function restart(): void {
    match = false;
    section.removeAttribute("data-match");
    status.textContent = SAYS.start;
    fill.textContent = "Fill them in";
    show();
    wake();
  }

  input.addEventListener("input", () => {
    filling++;
    input.value = input.value.replace(/\D/g, "").slice(0, 4);
    check();
  });
  fill.addEventListener("click", async () => {
    const now = ++filling;
    input.value = "";
    input.readOnly = false;
    panel.dataset.state = "";
    if (match) return restart();
    for (let i = 1; i <= 4; i++) {
      if (now !== filling) return;
      input.value = RIGHT.slice(0, i);
      check();
      if (!calm()) await new Promise((done) => setTimeout(done, 170));
    }
  });
  status.textContent = SAYS.start;
  show();

  return {
    areas: [section],
    layout() {
      const now = pull();
      rope.settle(now, now.goal, slim() ? 1.05 : 1.12);
    },
    step: (times) => rope.step(pull(), times),
    draw(pen, view) {
      drawRope(pen, rope, {}, view, style());
      const { x, y, turn } = seat();
      drawPlug(pen, { x, y }, { scale: size(), turn, tip: false }, view.dark);
    },
  };
}
