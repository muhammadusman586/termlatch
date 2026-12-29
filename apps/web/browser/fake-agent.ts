import {
  decodeInput,
  parseClientMessage,
  type AgentMessage,
  type ClientMessage,
} from "@termlatch/protocol";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join } from "node:path";
import { WebSocketServer, type WebSocket } from "ws";

const dist = join(import.meta.dirname, "../dist");
const types: Record<string, string> = {
  ".css": "text/css",
  ".html": "text/html",
  ".js": "text/javascript",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

export const invite = "Ab-_".repeat(10) + "xyz";
const policy = (host: string) =>
  [
    "default-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self'",
    `connect-src ws://${host}/terminal`,
  ].join("; ");

export class FakeAgent {
  readonly requests: string[] = [];
  readonly messages: ClientMessage[] = [];
  readonly invalid: string[] = [];
  readonly inputFrames: { epoch: number; data: Uint8Array }[] = [];
  readonly #server = createServer(async (request, response) => {
    this.requests.push(request.url!);
    const path = request.url === "/" ? "/index.html" : request.url!;
    const body = await readFile(join(dist, path)).catch(() => undefined);
    response.writeHead(body ? 200 : 404, {
      "content-type": types[extname(path)] ?? "text/plain",
      "content-security-policy": policy(request.headers.host!),
    });
    response.end(body);
  });
  readonly #sockets = new WebSocketServer({ server: this.#server, path: "/terminal" });
  socket: WebSocket | undefined;

  constructor() {
    this.#sockets.on("connection", (socket) => {
      this.socket = socket;
      socket.on("message", (data: Buffer, isBinary) => {
        if (isBinary) {
          const frame = decodeInput(data);
          if (frame) this.inputFrames.push(frame);
          else this.invalid.push("input");
        } else {
          const message = parseClientMessage(data.toString());
          if (message) this.messages.push(message);
          else this.invalid.push(data.toString());
        }
      });
    });
  }

  async listen(): Promise<string> {
    await new Promise<void>((done) => this.#server.listen(0, "127.0.0.1", done));
    return `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}/`;
  }

  get input(): string {
    return Buffer.concat(this.inputFrames.map((frame) => frame.data)).toString();
  }

  of<T extends ClientMessage["t"]>(type: T): Extract<ClientMessage, { t: T }>[] {
    return this.messages.filter(
      (message): message is Extract<ClientMessage, { t: T }> => message.t === type,
    );
  }

  send(message: AgentMessage): void {
    this.socket!.send(JSON.stringify(message));
  }

  grant(mode: "view" | "type", epoch = 1, seq = 0, cols = 80, rows = 24): void {
    this.send({ t: "grant", epoch, mode, seq, cols, rows });
  }

  output(data: string | Uint8Array): void {
    this.socket!.send(Buffer.from(data as string), { binary: true });
  }

  async close(): Promise<void> {
    this.#sockets.clients.forEach((client) => client.terminate());
    this.#server.closeAllConnections();
    await new Promise((done) => this.#server.close(done));
  }
}
