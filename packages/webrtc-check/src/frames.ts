export const FRAME_SIZE = 16384;
export const FRAME_COUNT = 64;
export const FIXED_TEXT_BROWSER = "termlatch fixed text from browser";
export const FIXED_TEXT_AGENT = "termlatch fixed text from agent";

export function frameBytes(direction: number, index: number): Uint8Array {
  const out = new Uint8Array(FRAME_SIZE);
  const view = new DataView(out.buffer);
  view.setUint32(0, index);
  out[4] = direction;
  let state = (index * 2654435761 + direction * 40503) >>> 0;
  for (let i = 5; i < FRAME_SIZE; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    out[i] = state >>> 24;
  }
  return out;
}

export function frameMatches(
  direction: number,
  index: number,
  data: Uint8Array,
): boolean {
  if (data.length !== FRAME_SIZE) return false;
  const expected = frameBytes(direction, index);
  for (let i = 0; i < FRAME_SIZE; i++) if (data[i] !== expected[i]) return false;
  return true;
}
