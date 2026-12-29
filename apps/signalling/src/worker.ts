import { MAX_FRAME_BYTES, parseSignal, type Signal } from "@termlatch/protocol";
import { Admission, lifetime } from "./limits.js";
import { RoomState, type Peer } from "./room.js";

interface Env {
  ROOMS: DurableObjectNamespace;
  ROOM_TTL_MS?: string;
}

const admission = new Admission();

function upgrade(handle: (ws: WebSocket) => void) {
  const pair = new WebSocketPair();
  pair[1].accept();
  handle(pair[1]);
  return new Response(null, { status: 101, webSocket: pair[0] });
}

function close(ws: WebSocket) {
  if (ws.readyState !== WebSocket.CLOSED) ws.close(1000);
}

export class Room {
  private state = new RoomState();
  private ttl: number;

  constructor(_ctx: DurableObjectState, env: Env) {
    const ms = Number(env.ROOM_TTL_MS);
    this.ttl = ms > 0 && ms < lifetime ? ms : lifetime;
  }

  fetch(request: Request) {
    const register = new URL(request.url).pathname === "/register";
    return upgrade((ws) => {
      const peer: Peer = {
        send: (frame: Signal) => ws.send(JSON.stringify(frame)),
        close: () => close(ws),
      };
      ws.addEventListener("message", (event) => this.state.receive(peer, event.data));
      const disconnect = () => {
        close(ws);
        this.state.disconnect(peer);
      };
      ws.addEventListener("close", disconnect);
      ws.addEventListener("error", disconnect);
      const accepted = register
        ? this.state.register(peer, this.ttl)
        : this.state.join(peer);
      if (!accepted) peer.close();
    });
  }
}

function bridge(client: WebSocket, ip: string, rooms: DurableObjectNamespace) {
  let upstream: WebSocket | undefined;
  let ended = false;
  let frames = 0;
  const timer = setTimeout(stop, 5000);

  function stop() {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    admission.leave();
    close(client);
    if (upstream) close(upstream);
  }

  async function route(data: unknown) {
    const first = parseSignal(data);
    if (first?.t !== "register" && first?.t !== "join") return stop();
    if (!admission.route(ip, first.room, first.t === "register")) return stop();
    const room = rooms.getByName(first.room);
    const response = await room.fetch("https://room.internal/" + first.t, {
      headers: { Upgrade: "websocket" },
    });
    const ws = response.webSocket;
    if (!ws) return stop();
    ws.accept();
    if (ended) return close(ws);
    clearTimeout(timer);
    upstream = ws;
    ws.addEventListener("close", stop);
    ws.addEventListener("error", stop);
    ws.addEventListener("message", (event) => client.send(event.data));
    if (first.t === "register") {
      const challenge: Signal = { t: "challenge", body: first.body };
      ws.send(JSON.stringify(challenge));
    }
  }

  client.addEventListener("close", stop);
  client.addEventListener("error", stop);
  client.addEventListener("message", ({ data }) => {
    if (ended) return;
    if (++frames === 1) {
      void route(data).catch(stop);
      return;
    }
    if (
      !upstream ||
      frames > 8 ||
      typeof data !== "string" ||
      data.length > MAX_FRAME_BYTES ||
      new TextEncoder().encode(data).length > MAX_FRAME_BYTES
    )
      return stop();
    upstream.send(data);
  });
}

export default {
  fetch(req, env) {
    const url = new URL(req.url);
    if (
      req.method !== "GET" ||
      url.pathname !== "/signal" ||
      url.search ||
      req.headers.get("Upgrade")?.toLowerCase() !== "websocket"
    )
      return new Response(null, { status: 400 });
    if (
      url.hostname !== "127.0.0.1" ||
      req.headers.get("Host") !== url.host ||
      req.headers.get("Origin") !== url.origin
    )
      return new Response(null, { status: 403 });
    const ip = req.headers.get("CF-Connecting-IP") ?? "local";
    if (!admission.enter(ip)) return new Response(null, { status: 429 });
    return upgrade((client) => bridge(client, ip, env.ROOMS));
  },
} satisfies ExportedHandler<Env>;
