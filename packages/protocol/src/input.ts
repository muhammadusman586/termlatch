import { MAX_FRAME_BYTES } from "./limits.js";

const HEADER_BYTES = 4;

export const MAX_INPUT_BYTES = MAX_FRAME_BYTES - HEADER_BYTES;

export type InputFrame = { epoch: number; data: Uint8Array };

export function encodeInput(epoch: number, data: Uint8Array): Uint8Array<ArrayBuffer> {
  if (!Number.isInteger(epoch) || epoch < 1 || epoch > 0xffffffff) {
    throw new RangeError("Invalid epoch");
  }
  if (data.byteLength < 1 || data.byteLength > MAX_INPUT_BYTES) {
    throw new RangeError("Invalid input size");
  }

  const frame = new Uint8Array(HEADER_BYTES + data.byteLength);
  new DataView(frame.buffer).setUint32(0, epoch);
  frame.set(data, HEADER_BYTES);
  return frame;
}

export function decodeInput(frame: Uint8Array): InputFrame | undefined {
  if (frame.byteLength <= HEADER_BYTES || frame.byteLength > MAX_FRAME_BYTES) {
    return undefined;
  }

  const epoch = new DataView(frame.buffer, frame.byteOffset, HEADER_BYTES).getUint32(0);
  return epoch === 0 ? undefined : { epoch, data: frame.slice(HEADER_BYTES) };
}
