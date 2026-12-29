import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { startShell } from "../apps/agent/src/shell.ts";

assert.equal(process.platform, "darwin");
const agent = createRequire(new URL("../apps/agent/package.json", import.meta.url));
const version = agent("node-pty/package.json").version;
assert.equal(version, agent("./package.json").dependencies["node-pty"]);

process.env.SHELL = "/bin/sh";
process.env.ENV = "/dev/null";
process.env.HISTFILE = "/dev/null";
process.env.PS1 = "";
const shell = startShell({ cols: 83, rows: 29 });
const chunks = [];
shell.onOutput((bytes) => chunks.push(bytes));
const result = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => {
    shell.stop();
    reject(new Error("PTY did not exit within 10 seconds"));
  }, 10_000);
  shell.onExit((event) => {
    clearTimeout(timer);
    resolve(event);
  });
  shell.write(Buffer.from("/bin/stty size && exit 0 || exit 1\n"));
});

assert.equal(result.exitCode, 0);
assert.ok(!result.signal);
assert.ok(Buffer.concat(chunks).toString().split(/\r?\n/).includes("29 83"));
console.log(`node-pty ${version} started and returned the expected terminal size`);
