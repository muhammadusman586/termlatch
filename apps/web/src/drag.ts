const START = 8;

export function scrollByFinger(
  parent: HTMLElement,
  scroll: (far: number) => number,
  signal: AbortSignal,
): void {
  let last: number | undefined;
  let moving = false;
  let rest = 0;

  parent.addEventListener(
    "pointerdown",
    (event) => {
      if (event.pointerType !== "touch" || !event.isPrimary) return;
      last = event.clientY;
      moving = false;
      rest = 0;
    },
    { signal },
  );
  parent.addEventListener(
    "pointermove",
    (event) => {
      if (last === undefined || !event.isPrimary) return;
      const far = last - event.clientY;
      if (!moving && Math.abs(far) < START) return;
      if (!moving) parent.setPointerCapture(event.pointerId);
      moving = true;
      last = event.clientY;
      rest = scroll(rest + far);
    },
    { signal },
  );
  for (const type of ["pointerup", "pointercancel"]) {
    parent.addEventListener(type, () => (last = undefined), { signal });
  }
}
