import { createHold } from "./hold.js";
import { createInside } from "./inside.js";
import { createModes } from "./modes.js";
import { createOver } from "./over.js";
import { createPull } from "./pull.js";
import { calm, createStage, one, pageWidth } from "./stage.js";
import type { Part, Wake } from "./stage.js";
import { createStands, createThread } from "./thread.js";

const wake: Wake = (time) => stage.wake(time);
const over = createOver(wake);
const parts: Part[] = [
  over,
  createHold(wake),
  createModes(wake),
  createInside(wake),
  createPull(wake),
  createStands(),
  createThread(),
];
let laid = "";

function near(part: Part): boolean {
  const spare = innerHeight * 0.3;
  return part.areas.some((area) => {
    const { top, bottom } = area.getBoundingClientRect();
    return bottom > -spare && top < innerHeight + spare;
  });
}

const stage = createStage(one<HTMLCanvasElement>(".cord"), {
  layout() {
    const now = `${pageWidth()} ${document.documentElement.scrollHeight} ${calm()}`;
    if (now === laid) return;
    laid = now;
    for (const part of parts) part.layout();
  },
  step(times) {
    for (const part of parts) if (calm() || near(part)) part.step(times);
  },
  draw(pen, view) {
    for (const part of parts) if (near(part)) part.draw(pen, view);
  },
});

one(".more").addEventListener("click", () => over.again());
stage.refit();
void document.fonts.ready.then(() => {
  laid = "";
  stage.refit();
});
stage.wake(260);
addEventListener("pageshow", () => stage.wake(200));
