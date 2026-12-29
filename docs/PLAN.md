# Plan

Each milestone must pass before the next one is released.

## First: the landing page

The owner made this the top priority on 29 December 2026 (#53). It comes before the milestones that are still open. Fixes to work already in review continue.

- One page: what Termlatch does, a pretend terminal to try, how pairing keeps it safe, and what works today.
- It keeps the long cord look and claims only what has been tested.
- It lives in `apps/site`, apart from the terminal page, and never connects to a Mac.
- Order: story and two first screens, the owner picks one, the whole design, the owner's yes, then the build and tests.
- Putting it online needs the owner's yes.

## Milestones

| Milestone            | Passes when                                                                                                                                             |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M0 Local terminal    | One command opens a working shell in a browser on the same Mac, unauthorised access gets nothing, and a harmless browser WebRTC test succeeds           |
| M1 Phone pairing     | The owner scans a QR code, enters the phone’s four-digit code on the Mac, approves access, uses a real terminal on the phone and can revoke it at once  |
| M2 Reliability       | Reload, disconnect and network changes recover, the relay is tested, unsupported networks are documented, and Esc, Tab, Ctrl and arrows work on a phone |
| M3 Collaboration     | Both sides type, exactly one terminal answers, viewers cannot inject anything                                                                           |
| M4 Convenience       | Reviewed short code, comfortable phone keyboard, finished interface, reproducible Mac install                                                           |
| M5 Unattended access | Separately reviewed enrolment, revocation, pinned client, always-on agent and menu bar app                                                              |

## M0 pass test

- One command opens a bundled page from a random port on `127.0.0.1`, with a random single-use invitation.
- Exact `Host` and `Origin` are required. The owner approves in the terminal; the default is deny.
- Typing, Unicode, Ctrl+C, resize and large output work in a new shell.
- A connection without a valid invitation gets no prompt and no shell. Reusing an invitation fails.
- Stopping the command disconnects at once. Nothing listens outside `127.0.0.1`.
- WebRTC between a real browser and the agent carries fixed text only, never a shell.

## M1 approval test

- Use two mock browsers with the same invitation and identical labels. Let the unintended browser reserve first. The owner's phone sees that the link is in use and receives no code. No shell, output or input permission is available.
- On a fresh link, the intended phone alone shows the four-digit code over its verified channel. Enter it on the Mac, then approve view or type. A code alone gives no access.
- Try a wrong code, refusal, disconnect, a 60-second timeout and approval after expiry. Each ends that invitation. A second attempt or a different browser cannot inherit approval.

M1 on a real phone needs hosting, which needs the owner's yes.
