import { MAX_FRAME_BYTES } from "@termlatch/protocol";
import { beforeEach, expect, it, vi } from "vitest";
import { startSession } from "../../agent/src/session.ts";
import { Session, type State } from "../src/session.js";
import type { TransportEvents } from "../src/transport.js";

type Frame = string | Uint8Array;

const settle = () => new Promise((resolve) => setTimeout(resolve));
const bytes = (text: string) => new TextEncoder().encode(text);

let toPage: Frame[];
let toMac: Frame[];
let states: State[];
let output: (data: Buffer) => void;
let page: Session;
let mac: ReturnType<typeof startSession>;
const shell = {
  onOutput: (receive: typeof output) => {
    output = receive;
  },
  onExit: () => {},
  write: vi.fn(),
  resize: vi.fn(),
  pause: vi.fn(),
  resume: vi.fn(),
  stop: vi.fn(async () => {}),
};

let events: TransportEvents;
const deliverToPage = async () => {
  for (const frame of toPage.splice(0)) {
    if (typeof frame === "string") events.text(frame);
    else events.binary(frame);
  }
  await settle();
};
const deliverToMac = () => toMac.splice(0).forEach((frame) => mac.receive(frame));

beforeEach(async () => {
  vi.clearAllMocks();
  toPage = [];
  toMac = [];
  states = [];
  page = new Session({
    connect: (given) => {
      events = given;
      return { send: (data) => toMac.push(data) > 0, close: () => {} };
    },
    screen: { write: (_data, done) => done(), resize: () => {} },
    onState: (state) => states.push(state),
    onGap: () => {},
    onRefused: () => {},
  });
  mac = startSession(
    {
      send: (frame) =>
        toPage.push(frame instanceof Uint8Array ? frame : JSON.stringify(frame)),
      close: () => {},
    },
    "type",
    () => shell,
  );
  await deliverToPage();
});

it("resumes a paused shell when acks cross with a new grant", async () => {
  output(Buffer.alloc(16 * MAX_FRAME_BYTES));
  expect(shell.pause).toHaveBeenCalledOnce();
  await deliverToPage();
  mac.grant("view");
  deliverToMac();
  expect(shell.resume).not.toHaveBeenCalled();
  await deliverToPage();
  deliverToMac();
  expect(shell.resume).toHaveBeenCalledOnce();
  expect(states.at(-1)).toEqual({ name: "connected", mode: "view" });
});

it("loses input that crosses with a new grant and accepts input after it", async () => {
  page.type(bytes("old"));
  mac.grant("type");
  deliverToMac();
  await deliverToPage();
  page.type(bytes("new"));
  deliverToMac();
  expect(shell.write.mock.calls).toEqual([[bytes("new")]]);
});
