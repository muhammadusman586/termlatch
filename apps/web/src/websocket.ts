import type { Connect } from "./transport.js";

export function webSocket(url: string): Connect {
  return (events) => {
    const socket = new WebSocket(url);
    socket.binaryType = "arraybuffer";
    socket.addEventListener("open", () => events.open());
    socket.addEventListener("close", () => events.close());
    socket.addEventListener("message", ({ data }: MessageEvent<string | ArrayBuffer>) => {
      if (typeof data === "string") events.text(data);
      else events.binary(new Uint8Array(data));
    });

    return {
      send: (data) => {
        if (socket.readyState === WebSocket.OPEN) socket.send(data);
        return true;
      },
      close: () => socket.close(),
    };
  };
}
