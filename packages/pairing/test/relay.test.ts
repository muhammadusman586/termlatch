import { once } from "node:events";
import { it, expect, vi } from "vitest";
import WebSocket from "ws";
import { parseSignal } from "@termlatch/protocol";
import { local } from "../../../apps/signalling/local.ts";
import { startMac } from "../src/mac.ts";
import { parseLink, nonce, frame, seal, open } from "../src/wire.ts";

it("rejects altered, repeated and unrelated offers before any prompt via the local Worker", async () => {
  const runtime = await local();
  const published = Promise.withResolvers<string>();
  const prompt = vi.fn(async () => "");
  const mac = startMac(runtime.origin, published.resolve, prompt);
  const { r, key } = parseLink(await published.promise, runtime.origin)!;
  const sockets: WebSocket[] = [];

  async function challenge() {
    const ws = new WebSocket(runtime.origin + "/signal", { origin: runtime.origin });
    sockets.push(ws);
    await once(ws, "open");
    ws.send(frame({ v: 1, t: "join", room: r }));
    const [raw] = await once(ws, "message");
    const msg = parseSignal(raw.toString());
    if (msg?.t !== "challenge") throw new Error("Missing challenge");
    const decoded = await open(key, r, msg.body);
    if (!decoded) throw new Error("Unreadable challenge");
    return { ws, a: decoded.a };
  }

  async function rejected(ws: WebSocket, body: string) {
    let received = false;
    ws.on("message", () => {
      received = true;
    });
    ws.send(frame({ t: "offer", body }));
    await once(ws, "close");
    expect(received).toBe(false);
    expect(prompt).not.toHaveBeenCalled();
  }

  try {
    const { ws, a } = await challenge();
    const sdp =
      "m=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=fingerprint:sha-256 " +
      Array(32).fill("00").join(":") +
      "\r\n";
    const offer = {
      v: 1,
      r,
      role: "browser",
      kind: "offer",
      a,
      b: nonce(),
      sdp,
    } as const;
    const body = await seal(key, offer);
    const changed = body.replace(
      /(\.\.[\w-]+\.)(.)/,
      (_, prefix, c) => prefix + (c === "A" ? "B" : "A"),
    );
    await rejected(ws, changed);
    await rejected((await challenge()).ws, changed);
    await rejected((await challenge()).ws, await seal(key, { ...offer, a: nonce() }));
    await rejected((await challenge()).ws, await seal(key, { ...offer, sdp: "invalid" }));
    await rejected(
      (await challenge()).ws,
      await seal(crypto.getRandomValues(new Uint8Array(32)), offer),
    );
  } finally {
    mac.stop();
    for (const ws of sockets) ws.terminate();
    await runtime.stop();
  }
}, 15000);
