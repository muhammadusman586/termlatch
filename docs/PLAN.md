# Plan

Nothing is released before its own milestone test passes.

## First release

On 29 December 2026 the owner asked Plum to treat Termlatch as Plum's own product and complete it. The first release is done when the owner can use it from a phone:

1. The landing page is online and tested (#53).
2. A reload brings the local terminal back (#11).
3. One command installs and starts it, one removes it (#16).
4. Esc, Tab, Ctrl and arrows work on a phone (#13).
5. A phone that loses its connection comes back within a minute, after a fresh code on the Mac (#11).
6. The pairing page is hosted and a real phone passes the M1 test on two networks (#10).

Work on 2 to 5 may run at the same time and does not wait for the phone trial. Hosting the terminal service, signing in to accounts and paid services still need the owner.

After the first release: shared typing (#14), the short code (#15), the always-on agent (#17) and the relay (#12). The link and QR already cover pairing, and an always-on agent needs its own security review. Networks that block direct connections stay unsupported until the relay exists.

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
