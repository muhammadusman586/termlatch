import { once } from "node:events";
import { createServer, type IncomingMessage } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import { agentMessageSchema, MAX_FRAME_BYTES, type Mode } from "@termlatch/protocol";
import { invitation, lifetime } from "./invitation.ts";
import { loadPage } from "./page.ts";
import { startSession, type Channel } from "./session.ts";
import { startShell } from "./shell.ts";

function allowed(req: IncomingMessage, host: string, upgrade: boolean) {
  const { host: hosts, origin: origins } = req.headersDistinct;
  if (hosts?.length !== 1 || hosts[0] !== host) return false;
  if (!origins) return !upgrade;
  return origins.length === 1 && origins[0] === `http://${host}`;
}

export async function serve(
  dist: string,
  approve: () => Promise<Mode | undefined>,
  finished: () => void,
) {
  const page = loadPage(dist);
  const sockets = new WebSocketServer({
    noServer: true,
    perMessageDeflate: false,
    maxPayload: MAX_FRAME_BYTES,
    maxFragments: 64,
  });
  const server = createServer((req, res) => {
    if (!allowed(req, host, false)) return res.writeHead(403).end();
    page(req, res, host);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error("Missing port");
  const host = `127.0.0.1:${address.port}`;
  const invite = invitation();
  const expiry = setTimeout(stop, lifetime);
  let owner: WebSocket | undefined;
  let session: ReturnType<typeof startSession> | undefined;
  let stopped = false;

  function stop() {
    if (stopped) return;
    stopped = true;
    clearTimeout(expiry);
    server.close();
    server.closeAllConnections();
    for (const ws of sockets.clients) ws.terminate();
    sockets.close();
    void Promise.resolve(session?.stop()).then(finished);
  }

  async function grant(ws: WebSocket) {
    const mode = await approve();
    if (stopped) return;
    if (ws.readyState !== WebSocket.OPEN) return stop();
    const channel: Channel = {
      send(frame) {
        if (ws.readyState !== WebSocket.OPEN) return;
        ws.send(
          frame instanceof Uint8Array
            ? frame
            : JSON.stringify(agentMessageSchema.parse(frame)),
        );
      },
      close() {
        ws.close();
        setTimeout(stop, 1000).unref();
      },
    };
    if (!mode) {
      channel.send({ t: "denied" });
      channel.close();
      return;
    }
    session = startSession(channel, mode, startShell);
  }

  function connect(ws: WebSocket) {
    const deadline = setTimeout(() => ws.terminate(), 5000);
    ws.on("error", () => ws.terminate());
    ws.once("close", () => {
      clearTimeout(deadline);
      if (ws === owner) stop();
    });
    ws.on("message", (raw, binary) => {
      if (stopped || !Buffer.isBuffer(raw)) return ws.terminate();
      const frame = binary ? raw : raw.toString("utf8");
      if (ws !== owner) {
        if (owner || !invite.consume(frame)) return ws.terminate();
        owner = ws;
        clearTimeout(deadline);
        clearTimeout(expiry);
        for (const other of sockets.clients) if (other !== ws) other.terminate();
        void grant(ws).catch(stop);
        return;
      }
      if (!session) return stop();
      try {
        session.receive(frame);
      } catch {
        stop();
      }
    });
  }

  server.on("upgrade", (req, socket, head) => {
    if (stopped || owner || req.url !== "/terminal" || !allowed(req, host, true)) {
      socket.destroy();
      return;
    }
    sockets.handleUpgrade(req, socket, head, connect);
  });
  return { link: `http://${host}/#${invite.token}`, stop };
}
