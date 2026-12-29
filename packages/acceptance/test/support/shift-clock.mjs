const realNow = Date.now.bind(Date);
let shift = 0;
Date.now = () => realNow() + shift;
const { setTimeout: realSet, clearTimeout: realClear } = globalThis;
const timers = new Map();
globalThis.setTimeout = (act, delay = 0, ...args) => {
  const run = () => {
    timers.delete(timer);
    act(...args);
  };
  const timer = realSet(run, delay);
  timers.set(timer, { run, due: Date.now() + delay });
  return timer;
};
globalThis.clearTimeout = (timer) => {
  timers.delete(timer);
  realClear(timer);
};
process.on("SIGUSR2", () => {
  shift += 301_000;
  if (!process.env.SHIFT_TIMERS) return;
  for (const [timer, { run, due }] of [...timers]) {
    if (due > Date.now() || !timers.has(timer)) continue;
    realClear(timer);
    run();
  }
});
