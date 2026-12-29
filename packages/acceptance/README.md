# M0 acceptance and attack tests

Runs the real agent (`apps/agent/src/cli.ts`) in a PTY and the real page (`apps/web`) in Chromium, WebKit and Firefox. The page's state is read from `data-scene` on the `html` element. Everything stays on 127.0.0.1. Shells run harmless commands under a temporary `HOME`. Approval is typed into the PTY that launched the agent; there is no skip switch.

```sh
pnpm --filter @termlatch/acceptance test
pnpm --filter @termlatch/acceptance test:slow
```

The first run builds `apps/web`. `test:slow` uses real timers (about 7 minutes) and is not part of the normal run or of any pull request.

Needs `lsof` and `pgrep`. A missing `lsof` fails the tests instead of passing them.

## CI

`.github/workflows/browsers.yml` has an `acceptance` job. It runs only when `apps/web`, `apps/agent`, `packages/protocol`, `packages/acceptance` or the shared build files change. Page checks wait up to 15 s and each test up to 60 s, as in the web browser tests, because GitHub's WebKit machine is slow. Timing promises about the product (the page shows the cord out within 3 s of Ctrl+C, the shell is gone within 3 s) keep their own limits.

The two slow tests belong on a weekly schedule and a manual run (`workflow_dispatch`) of their own workflow, and before a release. They are not in any pull request.

## Files

| File                     | Covers                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `normal.accept.ts`       | Approve in the PTY, shell works, Unicode, Ctrl+C, resize, 400000 lines of output, stopping from the terminal, closing the page for a minute, `exit`, deny, view only. Three browsers each.                                                                                                                                                                            |
| `disconnect.accept.ts`   | Disconnect asks once, Stay and Escape keep the shell. Background jobs (running, stopped) are stopped and the agent and shell end after Disconnect, after closing the page for a minute and after Ctrl+C on the Mac, while a `nohup` job keeps running as the agent README says. Look holds typing back, Type resumes it, view only refuses Type. Three browsers each. |
| `unauthorised.accept.ts` | Wrong Host and Origin, path traversal, headers, upgrades on other paths, silent sockets, wrong, short, empty and malformed hello, reuse, a second socket, expiry, input before approval, a hostile cross-origin page, missing or wrong fragment, no leak of the link.                                                                                                 |
| `protocol.accept.ts`     | View-only enforcement, wrong epoch, 16 malformed frames, oversize frames, the exact 16 KiB limit, byte-exact output with frames at most 16 KiB, the shell pausing when the client never acknowledges.                                                                                                                                                                 |
| `network.accept.ts`      | Only `127.0.0.1:<port>` is listening, no UDP, not reachable by LAN address or `::1`, approval flags and variables do not bypass the prompt, only exact `view` or `type` approve, no TTY refuses, shell output does not reach the launching terminal.                                                                                                                  |
| `slow.accept.ts`         | 60 s default deny, the 5 minute invitation lifetime and the shell stopping one minute after its page went away, on real timers.                                                                                                                                                                                                                                       |

Invitation expiry in the normal run uses `shift-clock.mjs`, a preload that moves `Date.now` forward on SIGUSR2. With `SHIFT_TIMERS` set it also fires the timers that became due.

## Results

Run on main (agent with #34 and #35) merged with the page from #24 at 9c8ad8a (long cord, Disconnect that asks once, Look and Type): 126 passed, 2 slow tests skipped, 84 to 114 s on a Mac, two runs in a row. Slow tests: 2 passed in 369 s. `pnpm check`: 129 tests passed.

The earlier page had `#title` and `#detail`; the tests now follow the page's scenes (`waiting`, `typing`, `looking`, `lost`, `refused`, `ended`, `denied`, `missing`, `left`). A wrong or reused link now shows as `refused` (this link no longer works) and a cut connection after approval as `lost` (the cord came out); both changed on purpose.

Sensitivity check: with the old `SIGKILL`-only stop put back into the agent, all 9 background job tests fail. Earlier, 14 deliberate one-line breaks were applied to a throwaway copy of the agent, one at a time. 13 made a test fail (any Host and Origin, no Origin check on upgrade, any token, no expiry, viewers type, viewers resize, epoch ignored on input and on messages, listening on all interfaces, approval by default, skipped prompt, oversize input accepted, shell kept after close). One did not: removing the `owner ||` test in the upgrade handler, which has no visible effect because the invitation is single use and a second upgrade is refused earlier.

No real bug in the agent or page was found.

## Not proven

- The suite needs `apps/web` and fails without it.
- Re-grant and a new epoch per grant cannot be reached through the page, which allows one grant per run.
- Jobs started with `nohup` or `disown` survive Disconnect; the test pins this as documented, so a future change that kills them will fail it on purpose.
- The workflow job has not run on GitHub yet; its minutes are an estimate.
- The WebRTC leg of the M0 pass test is covered by the WebRTC browser checks, not here.
- No real phone and no Safari application; WebKit here is Playwright's build.
- The setup makes node-pty's `spawn-helper` executable so the harness can open PTYs. The agent repairs it itself; the fresh install check is in the install test, so this suite cannot catch that bug.
- Shell output from zsh over a PTY sometimes has `\r\r\n` (seen with plain node-pty and no agent), so the byte-exact check splits lines on one or more carriage returns.
- The tests are not part of `pnpm check`; they use their own config and `*.accept.ts` names.
