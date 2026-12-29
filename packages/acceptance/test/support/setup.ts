import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("../../../../", import.meta.url));

export default function setup() {
  const pty = dirname(createRequire(import.meta.url).resolve("node-pty/package.json"));
  const helper = join(
    pty,
    "prebuilds",
    `${process.platform}-${process.arch}`,
    "spawn-helper",
  );
  if (existsSync(helper) && !(statSync(helper).mode & 0o100)) chmodSync(helper, 0o755);
  execFileSync("pnpm", ["--filter", "@termlatch/web", "build"], {
    cwd: root,
    stdio: "ignore",
  });
}
