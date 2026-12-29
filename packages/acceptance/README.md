# M0 acceptance and attack tests

Runs the real agent (`apps/agent/src/cli.ts`) in a PTY and the real page (`apps/web`) in Chromium, WebKit and Firefox. Everything stays on 127.0.0.1. Shells run harmless commands under a temporary `HOME`. Approval is typed into the PTY that launched the agent; there is no skip switch.

```sh
pnpm --filter @termlatch/acceptance test
pnpm --filter @termlatch/acceptance test:slow
```

The first run builds `apps/web`. `test:slow` uses real timers (about 6 minutes) and is not part of the normal run.

## Files

| File                     | Covers                                                                                                                                                                                                                                                                |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `normal.accept.ts`       | Approve in the PTY, shell works, Unicode, Ctrl+C, resize, 400000 lines of output, stopping from the terminal, closing the page, `exit`, deny, view only. Three browsers each.                                                                                         |
| `unauthorised.accept.ts` | Wrong Host and Origin, path traversal, headers, upgrades on other paths, silent sockets, wrong, short, empty and malformed hello, reuse, a second socket, expiry, input before approval, a hostile cross-origin page, missing or wrong fragment, no leak of the link. |
| `protocol.accept.ts`     | View-only enforcement, wrong epoch, 16 malformed frames, oversize frames, the exact 16 KiB limit, byte-exact output with frames at most 16 KiB, the shell pausing when the client never acknowledges.                                                                 |
| `network.accept.ts`      | Only `127.0.0.1:<port>` is listening, no UDP, not reachable by LAN address or `::1`, approval flags and variables do not bypass the prompt, only exact `view` or `type` approve, no TTY refuses, shell output does not reach the launching terminal.                  |
| `slow.accept.ts`         | 60 s default deny and the 5 minute invitation lifetime on real timers.                                                                                                                                                                                                |

Invitation expiry in the normal run uses `shift-clock.mjs`, a preload that moves `Date.now` forward on SIGUSR2.

## Results

Run against main (agent, #23) plus the page from #24: 108 passed, 2 slow tests skipped, about 60 to 80 s. Slow tests: 2 passed in 367 s. Two full runs were green. No real bug in the agent or page was found.

Sensitivity check: 14 deliberate one-line breaks were applied to a throwaway copy of the agent, one at a time. 13 made a test fail (any Host and Origin, no Origin check on upgrade, any token, no expiry, viewers type, viewers resize, epoch ignored on input and on messages, listening on all interfaces, approval by default, skipped prompt, oversize input accepted, shell kept after close). One did not: removing the `owner ||` test in the upgrade handler, which has no visible effect because the invitation is single use and a second upgrade is refused earlier.

## Not proven

- The page is not on main yet; the suite needs `apps/web` and fails without it.
- Re-grant and a new epoch per grant cannot be reached in M0, which allows one grant per run.
- The WebRTC leg of the M0 pass test is covered by the WebRTC browser checks, not here.
- No real phone and no Safari application; WebKit here is Playwright's build.
- The setup makes node-pty's `spawn-helper` executable so the harness can open PTYs. The agent repairs it itself; the fresh install check is in the install test, so this suite cannot catch that bug.
- Shell output from zsh over a PTY sometimes has `\r\r\n` (seen with plain node-pty and no agent), so the byte-exact check splits lines on one or more carriage returns.
- The tests are not part of `pnpm check`; they use their own config and `*.accept.ts` names.
