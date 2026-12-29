import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { Terminal } from "@xterm/headless";
import { spawn } from "node-pty";
import { decodeQR } from "qr/decode.js";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { WebSocketServer } from "ws";
import { invitationText } from "../src/qr.ts";
import { ensureHelper } from "../src/shell.ts";

const display = { columns: 80, rows: 24, hasColors: () => true };
const example = "http://127.0.0.1:54321/#v1." + "a".repeat(22) + "." + "b".repeat(43);
const instructions = [
  "Scan this with your phone.",
  "",
  "It works once, for five minutes.",
  "Keep it private. Whoever opens",
  "it first can ask to get in.",
  "",
  "Next, your phone shows four",
  "digits. Type them here.",
  "",
  "Press Ctrl+C here to stop.",
];
const heading = [
  "Open this on your phone.",
  ...instructions.slice(1),
  "",
  "Open this private link:",
].join("\n");

beforeEach(() => {
  vi.stubEnv("TERM", "xterm-256color");
  vi.stubEnv("NO_COLOR", undefined);
  vi.stubEnv("NODE_DISABLE_COLORS", undefined);
});

afterEach(() => vi.unstubAllEnvs());

async function launch(...options: string[]) {
  ensureHelper();
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  onTestFinished(() => {
    for (const client of server.clients) client.terminate();
    server.close();
  });
  await once(server, "listening");
  server.on("connection", (ws) => {
    ws.once("message", () => ws.send(JSON.stringify({ t: "registered" })));
  });
  const address = server.address();
  if (!address || typeof address === "string") throw Error("Missing loopback port");
  const origin = "http://127.0.0.1:" + address.port;
  const cli = fileURLToPath(new URL("../src/rtc.ts", import.meta.url));
  const pty = spawn(process.execPath, [cli, origin, ...options], {
    cols: display.columns,
    rows: display.rows,
    name: "xterm-256color",
    env: { PATH: "/bin:/usr/bin", LANG: "en_US.UTF-8", TERM: "xterm-256color" },
  });
  let output = "";
  let exited = false;
  pty.onData((chunk) => {
    output += chunk;
  });
  pty.onExit(() => {
    exited = true;
  });
  onTestFinished(() => {
    if (!exited) pty.kill("SIGKILL");
  });
  const pattern = /http:\/\/127\.0\.0\.1:\d+\/#v1\.[\w-]{22}\.[\w-]{43}/;
  await vi.waitFor(() => expect(pattern.test(output)).toBe(true), { timeout: 3000 });
  const link = output.match(pattern)![0];
  const text = output;
  pty.write("\x03");
  await vi.waitFor(() => expect(exited).toBe(true));
  return { link, text };
}

function pixels(terminal: Terminal, background: number) {
  const scale = 6;
  const width = 45 * scale;
  const data = new Uint8Array(width * width * 3);
  for (let y = 0; y < 45; y++) {
    const row = terminal.buffer.active.getLine(Math.floor(y / 2))!;
    for (let x = 0; x < 45; x++) {
      const cell = row.getCell(x)!;
      const glyph = cell.getChars();
      const ink = glyph === "█" || glyph === (y % 2 ? "▄" : "▀");
      const fg = cell.isFgDefault()
        ? 255 - background
        : cell.getFgColor() === 16
          ? 0
          : 255;
      const bg = cell.isBgDefault() ? background : cell.getBgColor() === 231 ? 255 : 0;
      const colour = ink ? fg : bg;
      if (x < 4 || x >= 41 || y < 4 || y >= 41) expect(colour).toBe(255);
      for (let i = 0; i < scale; i++) {
        const offset = ((y * scale + i) * width + x * scale) * 3;
        data.fill(colour, offset, offset + scale * 3);
      }
    }
  }
  return { width, height: width, data };
}

const returnNotes = [
  "",
  "If supported, a dropped phone",
  "can come back within a minute",
  "with new digits. Wrong digits",
  "on return stop the shell.",
];

it.each([false, true])(
  "decodes the visible 80×24 QR on both themes with return %s",
  async (allowReturn) => {
    const { text, link } = await launch(...(allowReturn ? ["--return"] : []));
    const terminal = new Terminal({ cols: 80, rows: 24, allowProposedApi: true });
    onTestFinished(() => terminal.dispose());
    await new Promise<void>((resolve) => terminal.write(text, resolve));
    const buffer = terminal.buffer.active;
    expect(buffer.baseY).toBe(0);
    const notes = [...instructions, ...(allowReturn ? returnNotes : [])];
    for (let row = 0; row < 21; row++) {
      const note = notes[row] ?? "";
      expect(buffer.getLine(row)!.translateToString(true, 47) === note).toBe(true);
    }
    expect(
      buffer.getLine(21)!.translateToString(true, 47) === "Or open this private link:",
    ).toBe(true);
    expect(buffer.getLine(22)!.translateToString(true, 47) === link.slice(0, 33)).toBe(
      true,
    );
    const visible = Array.from({ length: 24 }, (_, y) =>
      buffer.getLine(y)!.translateToString(true),
    ).join("");
    expect(visible.includes(link)).toBe(true);
    for (const background of [255, 0]) {
      expect(
        decodeQR(pixels(terminal, background), { timeLimit: Infinity }) === link,
      ).toBe(true);
    }
  },
);

it("puts the link on its own line when there is room", () => {
  const text = invitationText(example, { ...display, columns: 120, rows: 30 });
  expect(text.split("\n")[0]?.endsWith(instructions[0]!)).toBe(true);
  expect(text.endsWith("\x1b[0m\n" + example + "\n")).toBe(true);
});

it("prints plain text when the QR or link would scroll out of view", () => {
  for (const [columns, rows] of [
    [44, 60],
    [80, 23],
    [78, 24],
  ] as const) {
    expect(invitationText(example, { ...display, columns, rows })).toBe(
      heading + "\n" + example + "\n",
    );
  }
});

it("prints plain text without colour support or when colour is disabled", () => {
  const plain = heading + "\n" + example + "\n";
  expect(invitationText(example, { ...display, hasColors: () => false })).toBe(plain);
  vi.stubEnv("NO_COLOR", "1");
  expect(invitationText(example, display)).toBe(plain);
});

it("adds the warning above the plain link only when requested", () => {
  const plain = { ...display, hasColors: () => false };
  expect(invitationText(example, plain, false)).toBe(heading + "\n" + example + "\n");
  expect(invitationText(example, plain, true)).toBe(
    heading.replace("stop.", "stop.\n" + returnNotes.join("\n")) + "\n" + example + "\n",
  );
});
