import type { AgentMessage } from "@termlatch/protocol";

export type StreamEvent = Uint8Array | Extract<AgentMessage, { t: "size" }>;

export function journal() {
  const data = Buffer.alloc(8 * 1024 * 1024);
  let end = 0;
  function append(frame: StreamEvent) {
    const length = frame instanceof Uint8Array ? frame.byteLength : 0;
    if (end + 2 + (length || 4) > data.length) return false;
    end = data.writeUInt16BE(length, end);
    if (frame instanceof Uint8Array) {
      data.set(frame, end);
      end += length;
    } else {
      end = data.writeUInt16BE(frame.cols, end);
      end = data.writeUInt16BE(frame.rows, end);
    }
    return true;
  }
  function* read(): Generator<StreamEvent> {
    let offset = 0;
    while (offset < end) {
      const length = data.readUInt16BE(offset);
      offset += 2;
      if (length) {
        yield data.subarray(offset, offset + length);
        offset += length;
      } else {
        yield {
          t: "size",
          cols: data.readUInt16BE(offset),
          rows: data.readUInt16BE(offset + 2),
        };
        offset += 4;
      }
    }
  }
  return { append, read };
}
