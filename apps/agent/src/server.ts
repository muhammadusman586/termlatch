import { once } from "node:events";
import { createServer, type IncomingMessage } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import {
  agentMessageSchema,
  MAX_FRAME_BYTES,
  parseClientMessage,
  type AgentMessage,
  type Mode,
} from "@termlatch/protocol";
import { invitation, lifetime } from "./invitation.ts";
import { loadPage } from "./page.ts";
import { startSession, type Channel } from "./session.ts";
import { tickets } from "./tickets.ts";
import { startShell } from "./shell.ts";

type TicketChain = ReturnType<typeof tickets>;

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
  let chain: TicketChain | undefined;

  function revoke() {
    chain?.revoke();
    chain = undefined;
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    revoke();
    clearTimeout(expiry);
    server.close();
    server.closeAllConnections();
    for (const ws of sockets.clients) ws.terminate();
    sockets.close();
    void Promise.resolve(session?.stop()).then(finished);
  }

  function send(ws: WebSocket, frame: AgentMessage | Uint8Array) {
    if (ws.readyState !== WebSocket.OPEN) return;
    ws.send(
      frame instanceof Uint8Array
        ? frame
        : JSON.stringify(agentMessageSchema.parse(frame)),
    );
  }

  const channel: Channel = {
    send(frame) {
      if (owner?.readyState !== WebSocket.OPEN) return;
      if (chain?.expired) return stop();
      send(owner, frame);
      if (!(frame instanceof Uint8Array) && frame.t === "grant") chain?.complete();
    },
    close() {
      revoke();
      if (!owner) return stop();
      owner.close();
      setTimeout(stop, 1000).unref();
    },
  };

  async function grant(ws: WebSocket) {
    const mode = await approve();
    if (stopped) return;
    if (ws.readyState !== WebSocket.OPEN) return stop();
    if (!mode) {
      channel.send({ t: "denied" });
      channel.close();
      return;
    }
    session = startSession(channel, mode, startShell, !!chain);
    if (chain?.current) channel.send({ t: "ticket", ticket: chain.current });
  }

  function connect(ws: WebSocket) {
    const deadline = setTimeout(() => ws.terminate(), 5000);
    let attempt: ReturnType<TicketChain["challenge"]>;
    function claim() {
      owner = ws;
      clearTimeout(deadline);
      clearTimeout(expiry);
      for (const other of sockets.clients) if (other !== ws) other.terminate();
    }

    function authenticate(frame: string | Uint8Array) {
      if (ws.readyState !== WebSocket.OPEN || owner || typeof frame !== "string")
        return ws.terminate();
      const message = parseClientMessage(frame);
      if (!session) {
        if (message?.t !== "hello") return ws.terminate();
        const candidate = message.resumeKey
          ? tickets(`http://${host}`, message.resumeKey, stop)
          : undefined;
        if (!invite.consume(frame)) return ws.terminate();
        chain = candidate;
        claim();
        void grant(ws).catch(stop);
        return;
      }
      if (!attempt) {
        if (message?.t !== "resume") return ws.terminate();
        const challenge = chain?.challenge(message.ticket, message.seq);
        if (!challenge) return ws.terminate();
        attempt = challenge;
        send(ws, { t: "challenge", nonce: challenge.nonce });
        return;
      }
      const { seq, prove } = attempt;
      attempt = undefined;
      if (message?.t !== "proof") return ws.terminate();
      const rotate = prove(message.signature);
      if (!rotate) return ws.terminate();
      if (!session.canResume(seq)) {
        if (seq !== null) return ws.terminate();
        send(ws, { t: "reload-off" });
        ws.close();
        return;
      }
      const ticket = rotate();
      if (!ticket) return ws.terminate();
      claim();
      channel.send({ t: "ticket", ticket });
      if (!session.resume(seq)) stop();
    }

    ws.on("error", () => ws.terminate());
    ws.once("close", () => {
      clearTimeout(deadline);
      if (ws !== owner || stopped) return;
      if (!chain || !session?.detach()) return stop();
      owner = undefined;
      chain.disconnect();
    });
    ws.on("message", (raw, binary) => {
      if (chain?.expired) return stop();
      if (stopped || !Buffer.isBuffer(raw)) return ws.terminate();
      const frame = binary ? raw : raw.toString("utf8");
      try {
        if (ws !== owner) return authenticate(frame);
        if (!session) return stop();
        session.receive(frame);
      } catch {
        if (ws === owner) stop();
        else ws.terminate();
      }
    });
  }

  server.on("upgrade", (req, socket, head) => {
    if (
      stopped ||
      owner ||
      (session && sockets.clients.size >= 8) ||
      req.url !== "/terminal" ||
      !allowed(req, host, true)
    ) {
      socket.destroy();
      return;
    }
    sockets.handleUpgrade(req, socket, head, connect);
  });
  return { link: `http://${host}/#${invite.token}`, stop };
}
