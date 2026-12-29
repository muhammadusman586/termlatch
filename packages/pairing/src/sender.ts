import { MAX_FRAME_BYTES } from "@termlatch/protocol";

const highWater = 256 * 1024;
const maxBytes = 2 * 1024 * 1024;
const maxFrames = 256;
const controlBytes = 64 * 1024;
const controlFrames = 512;

type Frame = string | Uint8Array<ArrayBuffer>;

export function terminalSender(dc: RTCDataChannel, lost: () => void) {
  const queue: { data: Frame; bytes: number }[] = [];
  let bytes = 0;
  let closed = false;
  let batch: { start: number; bytes: number; rejected: boolean } | undefined;

  function clear() {
    closed = true;
    dc.onbufferedamountlow = null;
    queue.length = 0;
    batch = undefined;
    bytes = 0;
  }

  function drain() {
    if (closed || batch || dc.readyState !== "open") return;
    try {
      while (queue.length && dc.bufferedAmount < highWater) {
        const item = queue.shift()!;
        bytes -= item.bytes;
        if (typeof item.data === "string") dc.send(item.data);
        else dc.send(item.data);
      }
    } catch {
      clear();
      lost();
    }
  }

  function commit() {
    batch = undefined;
    drain();
  }

  function send(data: Frame) {
    if (closed || dc.readyState !== "open") return false;
    if (typeof data === "string") {
      if (data.length > MAX_FRAME_BYTES) return false;
      const size = new TextEncoder().encode(data).byteLength;
      if (
        size > MAX_FRAME_BYTES ||
        bytes + size > maxBytes + controlBytes ||
        queue.length >= maxFrames + controlFrames
      )
        return false;
      queue.push({ data, bytes: size });
      bytes += size;
      commit();
      return true;
    }
    if (!batch) {
      batch = { start: queue.length, bytes, rejected: false };
      queueMicrotask(commit);
    }
    if (batch.rejected) return false;
    if (
      data.byteLength > MAX_FRAME_BYTES ||
      bytes + data.byteLength > maxBytes ||
      queue.length >= maxFrames
    ) {
      queue.length = batch.start;
      bytes = batch.bytes;
      batch.rejected = true;
      return false;
    }
    queue.push({ data: new Uint8Array(data), bytes: data.byteLength });
    bytes += data.byteLength;
    return true;
  }

  dc.bufferedAmountLowThreshold = highWater / 2;
  dc.onbufferedamountlow = drain;
  return { send, clear };
}
