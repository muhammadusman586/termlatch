import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { validate, verify } from "../apps/signalling/verify.mjs";

const [action, address, ...alternates] = process.argv.slice(2);
const dry = action === "dry";
const check = ["check", "check-off"].includes(action);
const off = ["off", "check-off"].includes(action);
const origin =
  address ?? (dry ? "https://termlatch-trial.example.workers.dev" : undefined);
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
function clean() {
  if (git("status", "--porcelain", "--untracked-files=all"))
    throw Error("Commit or move changes first.");
  return git("rev-parse", "HEAD");
}
function reviewed(revision) {
  const [main] = git(
    "-c",
    "credential.helper=",
    "ls-remote",
    "--exit-code",
    "https://github.com/muhammadusman586/termlatch.git",
    "refs/heads/main",
  ).split(/\s/);
  if (clean() !== revision || revision !== main)
    throw Error("Use the reviewed current main commit.");
}
async function confirm(message, expected) {
  const reader = createInterface({ input: process.stdin, output: process.stdout });
  try {
    if ((await reader.question(message + "\n> ")) !== expected)
      throw Error("Confirmation failed.");
  } finally {
    reader.close();
  }
}
async function run() {
  if (
    !["dry", "deploy", "off", "check", "check-off"].includes(action) ||
    (!check && alternates.length)
  )
    throw Error("Use dry, deploy, off, check or check-off. See docs/HOSTING.md.");
  if (!dry && (process.env.CI || !process.stdin.isTTY || !process.stdout.isTTY))
    throw Error("Live operations require an interactive owner terminal outside CI.");
  const revision = clean();
  if (!dry && !check) reviewed(revision);
  const stage = mkdtempSync(join(tmpdir(), "termlatch-"));
  try {
    execFileSync("git", ["archive", revision, "-o", join(stage, "source.tar")]);
    execFileSync("tar", ["-xf", join(stage, "source.tar"), "-C", stage]);
    const dir = join(stage, "apps/signalling");
    const file = join(dir, "wrangler.json");
    const config = JSON.parse(readFileSync(file, "utf8"));
    validate(origin, config);
    if (!off) {
      config.vars.TRIAL_ORIGIN = origin;
      config.workers_dev = true;
    }

    const env = {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      WRANGLER_LOG_PATH: join(stage, "wrangler.log"),
      WRANGLER_SEND_ERROR_REPORTS: "false",
      WRANGLER_SEND_METRICS: "false",
      CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV: "false",
    };
    const pnpm = (...args) =>
      execFileSync("pnpm", args, { cwd: stage, stdio: "inherit", env });
    pnpm("install", "--frozen-lockfile");
    if (action === "deploy") pnpm("check");
    writeFileSync(file, JSON.stringify(config));
    pnpm("--filter", "@termlatch/web", "build");
    if (check) {
      await verify(origin, alternates, join(stage, "apps/web/dist"), off);
      console.log(
        "HTTP and WebSocket checks passed. Live logging cannot be inferred from HTTP.",
      );
      await confirm(
        "Check the dashboard for logs, traces and previews off, no extra routes and all alternate URLs tested. Type verified to attest.",
        "verified",
      );
      console.log("Dashboard checks confirmed by operator.");
      return;
    }
    const wrangler = (...args) =>
      execFileSync(
        join(dir, "node_modules/.bin/wrangler"),
        ["deploy", "--config", file, ...args],
        { cwd: dir, env: args.length ? { ...env, HOME: stage } : env, stdio: "inherit" },
      );
    wrangler("--dry-run");
    if (dry) return;
    await confirm(
      "Verify the signed-in Free account and dedicated Worker. Reviewed commit " +
        revision +
        ". Type the exact address to " +
        action +
        " " +
        origin,
      origin,
    );
    reviewed(revision);
    wrangler();
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
run().catch((error) => {
  console.error(
    error.code === "ERR_ASSERTION"
      ? "Trial policy or address check failed."
      : error.message,
  );
  process.exitCode = 1;
});
