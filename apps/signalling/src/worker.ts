import { DurableObject } from "cloudflare:workers";
import { parseSignal } from "@termlatch/protocol";
import { Admission, lifetime } from "./limits.js";
import { RoomState, type Peer } from "./room.js";

interface Env {
  ASSETS?: Fetcher;
  RELAY: DurableObjectNamespace;
  TRIAL_ORIGIN: string;
  ROOM_TTL_MS?: string;
}

export class Trial extends DurableObject<Env> {
  private admission = new Admission();
  private rooms = new Map<string, RoomState>();
  private ttl: number;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const ms = Number(env.ROOM_TTL_MS);
    this.ttl = ms > 0 && ms < lifetime ? ms : lifetime;
  }

  fetch(request: Request) {
    const ip = request.headers.get("Client-IP");
    if (!ip || !this.admission.enter(ip)) return new Response(null, { status: 429 });
    const pair = new WebSocketPair();
    const ws = pair[1];
    ws.accept();
    let room: RoomState | undefined;
    let ended = false;
    let frames = 0;
    const timer = setTimeout(stop, 5000);
    const admission = this.admission;
    const peer: Peer = {
      send: (frame) => ws.send(JSON.stringify(frame)),
      close: stop,
    };

    function stop() {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      admission.leave();
      room?.disconnect(peer);
      if (ws.readyState !== WebSocket.CLOSED) ws.close(1000);
    }

    ws.addEventListener("close", stop);
    ws.addEventListener("error", stop);
    ws.addEventListener("message", ({ data }) => {
      if (ended) return;
      if (++frames > 8) return stop();
      if (room) return room.receive(peer, data);
      clearTimeout(timer);
      const first = parseSignal(data);
      if (
        first?.t !== "register" &&
        first?.t !== "join" &&
        first?.t !== "return-register" &&
        first?.t !== "return-join"
      )
        return stop();
      const id = first.room;
      if (first.t === "join" || first.t === "return-join") {
        room = this.rooms.get(id);
        if (!room && first.t === "return-join") peer.send({ t: "early" });
        if (!room?.join(peer)) stop();
        return;
      }
      if (this.rooms.size >= 8 || !this.admission.register(ip, id)) return stop();
      room = new RoomState(() => this.rooms.delete(id));
      this.rooms.set(id, room);
      room.register(
        peer,
        first.t === "return-register" ? Math.min(this.ttl, 60000) : this.ttl,
      );
      room.receive(peer, JSON.stringify({ t: "challenge", body: first.body }));
    });
    return new Response(null, { status: 101, webSocket: pair[0] });
  }
}

async function asset(req: Request, url: URL, assets: Fetcher) {
  const socket = url.protocol === "https:" ? "wss" : "ws";
  if (url.pathname === "/") url.pathname = "/index.html";
  const file = await assets.fetch(url, { method: req.method });
  const headers = new Headers(file.headers);
  headers.set(
    "Content-Security-Policy",
    [
      "default-src 'none'",
      "base-uri 'none'",
      "frame-ancestors 'none'",
      "form-action 'none'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "font-src 'self'",
      "img-src 'self'",
      `connect-src ${socket}://${url.host}/signal`,
    ].join("; "),
  );
  headers.set("Cache-Control", "no-store");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Cross-Origin-Resource-Policy", "same-origin");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  return new Response(file.body, { status: file.status, headers });
}

export default {
  fetch(req, env) {
    const url = new URL(req.url);
    if (!env.TRIAL_ORIGIN) return new Response(null, { status: 503 });
    const local =
      env.TRIAL_ORIGIN === "loopback" &&
      url.hostname === "127.0.0.1" &&
      url.protocol === "http:";
    if (
      req.headers.get("Host") !== url.host ||
      (!local && (url.protocol !== "https:" || url.origin !== env.TRIAL_ORIGIN))
    )
      return new Response(null, { status: 403 });
    if (url.search || (req.method !== "GET" && req.method !== "HEAD"))
      return new Response(null, { status: 400 });
    const upgrade = req.headers.get("Upgrade");
    if (url.pathname !== "/signal") {
      if (upgrade || !env.ASSETS) return new Response(null, { status: 404 });
      return asset(req, url, env.ASSETS);
    }
    if (req.method !== "GET" || upgrade?.toLowerCase() !== "websocket")
      return new Response(null, { status: 400 });
    const ip = req.headers.get("CF-Connecting-IP") ?? (local ? "local" : null);
    if (!ip || req.headers.get("Origin") !== url.origin)
      return new Response(null, { status: 403 });
    return env.RELAY.getByName("trial").fetch("https://relay.internal/signal", {
      headers: { Upgrade: "websocket", "Client-IP": ip },
    });
  },
} satisfies ExportedHandler<Env>;
