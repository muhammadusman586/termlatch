import { accessSync, chmodSync, constants, existsSync, lstatSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { spawn } from "node-pty";

export function ensureHelper(
  root = dirname(createRequire(import.meta.url).resolve("node-pty/package.json")),
) {
  if (process.platform !== "darwin") return;
  const dir = ["build/Release", "build/Debug", `prebuilds/darwin-${process.arch}`].find(
    (dir) => existsSync(join(root, dir, "pty.node")),
  );
  if (!dir) throw new Error("Missing node-pty binding");
  const file = join(root, dir, "spawn-helper");
  const info = lstatSync(file);
  if (!info.isFile()) throw new Error("Missing spawn-helper");
  if (!(info.mode & constants.S_IXUSR))
    chmodSync(file, (info.mode & 0o777) | constants.S_IXUSR);
  accessSync(file, constants.X_OK);
}

export type Size = { cols: number; rows: number };

export function startShell(size: Size) {
  ensureHelper();
  const pty = spawn(process.env.SHELL || "/bin/zsh", [], {
    ...size,
    name: "xterm-256color",
    encoding: null,
  });
  const exited = Promise.withResolvers<void>();
  let kill: NodeJS.Timeout | undefined;
  pty.onExit(() => {
    clearTimeout(kill);
    exited.resolve();
  });
  return {
    onOutput(receive: (data: Buffer) => void) {
      pty.onData((data) => {
        if (!Buffer.isBuffer(data)) throw new Error("Expected raw PTY output");
        receive(data);
      });
    },
    onExit(receive: (event: { exitCode: number; signal?: number }) => void) {
      pty.onExit(receive);
    },
    write: (data: Uint8Array) => pty.write(Buffer.from(data)),
    resize: ({ cols, rows }: Size) => pty.resize(cols, rows),
    pause: () => pty.pause(),
    resume: () => pty.resume(),
    stop() {
      pty.resume();
      pty.kill("SIGHUP");
      pty.kill("SIGCONT");
      kill = setTimeout(() => pty.kill("SIGKILL"), 750);
      return exited.promise;
    },
  };
}

export type Shell = ReturnType<typeof startShell>;
