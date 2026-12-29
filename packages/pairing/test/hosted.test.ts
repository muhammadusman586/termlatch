import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { encodeInput } from "@termlatch/protocol";
import WebSocket from "ws";
import { startRtcTerminal } from "../../../apps/agent/src/rtc.ts";
import { local } from "../../../apps/signalling/local.ts";
import { connectTerminal, pairPhone } from "../src/browser.ts";
import { STUN_SERVER } from "../src/network.ts";

const origin = "https://phone.example.test";
const signal = "wss://phone.example.test/signal";
const sockets = vi.hoisted(() => ({ origin: "", requested: vi.fn() }));
vi.mock("ws", async (load) => {
  const { default: Socket } = await load<typeof import("ws")>();
  return {
    default: class extends Socket {
      constructor(url: string, options: unknown) {
        sockets.requested(url, options);
        super(sockets.origin + "/signal", { origin: sockets.origin });
      }
    },
  };
});

const peer = vi.hoisted(() => vi.fn());
vi.mock("node-datachannel", () => ({ default: { PeerConnection: peer } }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  vi.useRealTimers();
});

async function transport() {
  const cert = new Uint8Array([1, 2, 3]);
  const fingerprint = Buffer.from(await crypto.subtle.digest("SHA-256", cert))
    .toString("hex")
    .match(/../g)!
    .join(":");
  const sdp = [
    "m=application 9 UDP/DTLS/SCTP webrtc-datachannel",
    "a=fingerprint:sha-256 " + fingerprint,
    "a=candidate:1 1 UDP 2122260223 192.168.0.1 50000 typ host",
    "a=candidate:2 1 UDP 1677729535 1.1.1.1 50100 typ srflx raddr 192.168.0.1 rport 50000",
    "",
  ].join("\r\n");
  const phone = {
    readyState: "open",
    bufferedAmount: 0,
    send: (value: unknown) => queueMicrotask(() => receive(value)),
    onmessage: vi.fn<(event: unknown) => void>(),
    onopen: () => {},
    onclose: () => {},
    close: vi.fn(),
  };
  const sent: string[] = [];
  const deliver = vi.fn((data: string) => {
    queueMicrotask(() => phone.onmessage({ data }));
    return true;
  });
  let phoneLeft: () => void;
  let receive: (value: unknown) => void;
  let ready: (channel: unknown) => void;
  let gathered: (state: string) => void;
  const remote = vi.fn();
  const closePeer = vi.fn();
  const actual = { algorithm: "sha-256", value: fingerprint };
  peer.mockImplementation(function () {
    return {
      onStateChange: vi.fn(),
      state: () => "connected",
      close: closePeer,
      onGatheringStateChange: (callback: typeof gathered) => {
        gathered = callback;
      },
      onDataChannel: (callback: typeof ready) => {
        ready = callback;
      },
      setRemoteDescription: (offer: string) => {
        remote(offer);
        queueMicrotask(() => gathered("complete"));
      },
      localDescription: () => ({ sdp }),
      remoteFingerprint: () => actual,
    };
  });
  const browser = vi.fn(
    class {
      sctp = {
        transport: { state: "connected", getRemoteCertificates: () => [cert.buffer] },
      };
      iceGatheringState = "complete";
      onicegatheringstatechange = () => {};
      createDataChannel = () => phone;
      createOffer = () => ({ sdp });
      localDescription = { sdp };
      setLocalDescription = () => this.onicegatheringstatechange();
      setRemoteDescription = ({ sdp }: { sdp: string }) => {
        remote(sdp);
        ready({
          getLabel: () => "pairing",
          getProtocol: () => "",
          isOpen: () => true,
          onClosed: (callback: () => void) => {
            phoneLeft = callback;
          },
          onError: vi.fn(),
          bufferedAmount: () => 0,
          onMessage: (callback: typeof receive) => {
            receive = callback;
          },
          sendMessage: (data: string) => {
            sent.push(JSON.parse(data).t);
            return deliver(data);
          },
          close: () => queueMicrotask(() => phone.onclose()),
        });
        phone.onopen();
      };
      close = vi.fn();
    },
  );
  vi.stubGlobal("RTCPeerConnection", browser);
  vi.stubGlobal("WebSocket", WebSocket);
  return {
    browser,
    remote,
    actual,
    sent,
    deliver,
    closePeer,
    leave: () => phoneLeft(),
    deliverNext: (data: string) => phone.onmessage({ data }),
  };
}

async function setup(pageOrigin = origin, wrong = false) {
  const runtime = await local();
  onTestFinished(() => runtime.stop());
  sockets.origin = runtime.origin;
  const network = await transport();
  vi.stubEnv("TERMLATCH_HOSTED_ORIGIN", origin);
  const link = Promise.withResolvers<string>();
  const code = Promise.withResolvers<string>();
  const mode = Promise.withResolvers<string>();
  const asked = Promise.withResolvers<void>();
  const stop = vi.fn(async () => {});
  const write = vi.fn();
  const connected = vi.fn();
  const shell = vi.fn(() => ({
    stop,
    write,
    onExit: vi.fn(),
    onOutput: vi.fn(),
    resize: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
  }));
  const prompt = vi.fn(async (step: string) => {
    if (step === "code") return wrong ? "" : code.promise;
    asked.resolve();
    return mode.promise;
  });
  const mac = startRtcTerminal(origin, link.resolve, prompt, shell, connected);
  onTestFinished(mac.revoke);
  vi.stubGlobal("location", {
    origin: pageOrigin,
    href: (await link.promise).replace(origin, pageOrigin),
  });
  vi.stubGlobal("history", { replaceState: vi.fn() });
  const granted = Promise.withResolvers<void>();
  const display = vi.fn(code.resolve);
  const accepted = vi.fn();
  const closed = vi.fn();
  const phone = connectTerminal(display, {
    accepted,
    text: () => granted.resolve(),
    binary: vi.fn(),
    close: closed,
  });
  onTestFinished(phone.close);
  return {
    mac,
    accepted,
    closed,
    phone,
    shell,
    connected,
    write,
    stop,
    asked,
    mode,
    granted,
    prompt,
    display,
    ...network,
  };
}

it("refuses hosted mode without an exact pin before opening a socket", () => {
  vi.stubEnv("TERMLATCH_HOSTED_ORIGIN", undefined);
  expect(() => startRtcTerminal(origin, vi.fn())).toThrow("Pairing origin not allowed");
  vi.stubEnv("TERMLATCH_HOSTED_ORIGIN", origin);
  expect(() => startRtcTerminal(origin + ".other.test", vi.fn())).toThrow(
    "Pairing origin not allowed",
  );
  expect(sockets.requested).not.toHaveBeenCalled();
});

it("pins WSS, verifies the code and mode before launch, and revokes immediately", async () => {
  const run = await setup();
  await run.asked.promise;
  expect(run.shell).not.toHaveBeenCalled();
  expect(run.accepted).toHaveBeenCalledOnce();
  expect(run.connected).not.toHaveBeenCalled();
  expect(run.sent).toEqual(["code", "accepted"]);
  run.phone.send(encodeInput(1, Uint8Array.of(65)));
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(run.write).not.toHaveBeenCalled();
  expect(run.prompt.mock.calls.map(([step]) => step)).toEqual(["code", "mode"]);
  expect(sockets.requested.mock.calls).toEqual([
    [signal, expect.objectContaining({ origin, rejectUnauthorized: true })],
    [signal, undefined],
  ]);
  expect(peer.mock.calls[0]?.[1]).toEqual({
    iceServers: [STUN_SERVER],
    maxMessageSize: 16384,
  });
  expect(run.browser).toHaveBeenCalledWith({ iceServers: [{ urls: STUN_SERVER }] });
  expect(run.remote).toHaveBeenCalledTimes(2);
  for (const [sdp] of run.remote.mock.calls) expect(sdp).not.toContain("192.168.");
  expect(await pairPhone(vi.fn())).toBe("busy");
  run.mode.resolve("type");
  await run.granted.promise;
  expect(run.shell).toHaveBeenCalledOnce();
  expect(run.connected).toHaveBeenCalledExactlyOnceWith("type");
  run.phone.send(encodeInput(2, Uint8Array.of(64)));
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(run.write).not.toHaveBeenCalled();
  run.phone.send(encodeInput(1, Uint8Array.of(65)));
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(run.write).toHaveBeenCalledOnce();
  run.phone.send(encodeInput(1, Uint8Array.of(66)));
  run.mac.revoke();
  expect(run.stop).toHaveBeenCalledOnce();
  expect(await run.mac.done).toBe("type");
  expect(await run.phone.done).toBe("stopped");
  expect(run.closed).toHaveBeenCalledExactlyOnceWith("stopped");
  expect(run.sent).toEqual(["code", "accepted", "approved", "grant", "stopped"]);
  expect(run.write).toHaveBeenCalledOnce();
  expect(await pairPhone(vi.fn())).toBe("failed");
});

it("expires at five minutes even during approval", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const now = Date.now();
  const run = await setup();
  vi.setSystemTime(now + 299000);
  await run.asked.promise;
  vi.setSystemTime(now + 300000);
  run.mode.resolve("type");
  expect(await run.mac.done).toBeUndefined();
  expect(run.shell).not.toHaveBeenCalled();
  expect(await pairPhone(vi.fn())).toBe("failed");
});

it("rejects another page origin before gathering ICE", async () => {
  const run = await setup("https://other.example.test");
  expect(await run.phone.done).toBe("failed");
  expect(run.browser).not.toHaveBeenCalled();
  expect(peer).not.toHaveBeenCalled();
  expect(run.prompt).not.toHaveBeenCalled();
});

it("rejects the wrong peer fingerprint before the code or shell", async () => {
  const run = await setup();
  run.actual.value = "mismatch";
  expect(await run.mac.done).toBeUndefined();
  expect(run.display).not.toHaveBeenCalled();
  expect(run.prompt).not.toHaveBeenCalled();
  expect(run.shell).not.toHaveBeenCalled();
});

it.each(["wrong-code", "denied", "timeout", "phone-left", "stopped"] as const)(
  "keeps %s on the Mac",
  async (reason) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const run = await setup(origin, reason === "wrong-code");
    if (reason !== "wrong-code") {
      await run.asked.promise;
      if (reason === "timeout") vi.setSystemTime(Date.now() + 60000);
      if (reason === "phone-left") run.leave();
      if (reason === "stopped") run.mac.revoke();
      run.mode.resolve(reason === "denied" ? "no" : "type");
    }
    expect(await run.mac.done).toBeUndefined();
    expect(run.mac.ending).toBe(reason);
    expect(run.shell).not.toHaveBeenCalled();
    expect(await run.phone.done).toBe("failed");
    expect(run.closed).toHaveBeenCalledExactlyOnceWith("failed");
    expect(run.sent).toEqual(reason === "wrong-code" ? ["code"] : ["code", "accepted"]);
    expect(run.accepted).toHaveBeenCalledTimes(reason === "wrong-code" ? 0 : 1);
  },
);

it.each(["dropped", "throws", "disconnect"] as const)(
  "ends as lost when the last message cannot arrive (%s)",
  async (fault) => {
    const run = await setup();
    run.mode.resolve("view");
    await run.granted.promise;
    run.deliver.mockImplementation(() => {
      if (fault === "throws") throw Error("closed");
      return false;
    });
    if (fault === "disconnect") run.leave();
    else run.mac.revoke();
    expect(run.stop).toHaveBeenCalledOnce();
    if (fault !== "disconnect")
      expect(run.stop.mock.invocationCallOrder[0]!).toBeLessThan(
        run.deliver.mock.invocationCallOrder.at(-1)!,
      );
    expect(run.sent.includes("stopped")).toBe(fault !== "disconnect");
    expect(await run.mac.done).toBe("view");
    expect(run.mac.ending).toBe(fault === "disconnect" ? "disconnected" : "revoked");
    expect(await run.phone.done).toBe("lost");
    expect(run.closed).toHaveBeenCalledExactlyOnceWith("lost");
  },
);

it("waits for local shell exit before reporting completion without waiting for the phone", async () => {
  const run = await setup();
  const exited = Promise.withResolvers<void>();
  run.stop.mockImplementation(() => exited.promise);
  run.mode.resolve("type");
  await run.granted.promise;
  const finished = vi.fn();
  void run.mac.done.then(finished);
  run.deliver.mockReturnValue(false);
  run.mac.revoke();
  expect(run.stop).toHaveBeenCalledOnce();
  await Promise.resolve();
  await Promise.resolve();
  expect(finished).not.toHaveBeenCalled();
  exited.resolve();
  expect(await run.mac.done).toBe("type");
  expect(run.mac.ending).toBe("revoked");
});

it("lets a queued stop reach the phone after the shell is already cut off", async () => {
  const run = await setup();
  run.mode.resolve("type");
  await run.granted.promise;
  let notice = "";
  run.deliver.mockImplementation((data) => {
    notice = data;
    return false;
  });
  run.mac.revoke();
  run.mac.revoke();
  expect(run.stop).toHaveBeenCalledOnce();
  run.phone.send(encodeInput(1, Uint8Array.of(65)));
  const shell = run.shell.mock.results[0]!.value;
  shell.onOutput.mock.calls[0]![0](Buffer.from("late"));
  shell.onExit.mock.calls[0]![0]({ exitCode: 0 });
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(run.write).not.toHaveBeenCalled();
  expect(run.sent.slice(4)).toEqual(["stopped"]);
  await new Promise<void>((resolve) => setImmediate(resolve));
  run.deliverNext(notice);
  expect(await run.phone.done).toBe("stopped");
  run.leave();
  expect(await run.mac.done).toBe("type");
  expect(run.closePeer).toHaveBeenCalledOnce();
});

it("keeps the Mac alive for at most 500 ms when the phone stays silent", async () => {
  const run = await setup();
  run.mode.resolve("type");
  await run.granted.promise;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  run.deliver.mockReturnValue(false);
  const complete = vi.fn();
  void run.mac.done.then(complete);
  run.mac.revoke();
  expect(run.stop).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(499);
  run.mac.revoke();
  expect(run.closePeer).not.toHaveBeenCalled();
  expect(complete).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  vi.useRealTimers();
  expect(run.closePeer).toHaveBeenCalledOnce();
  expect(await run.mac.done).toBe("type");
  expect(await run.phone.done).toBe("lost");
});
