# Plan

Each milestone must pass before the next one is released.

| Milestone            | Passes when                                                                                                                                             |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M0 Local terminal    | One command opens a working shell in a browser on the same Mac, unauthorised access gets nothing, and a harmless browser WebRTC test succeeds           |
| M1 Phone pairing     | The owner scans a QR code, approves on the Mac, uses a real terminal on the phone and can revoke it at once                                             |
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

M1 on a real phone needs hosting, which needs the owner's yes.
