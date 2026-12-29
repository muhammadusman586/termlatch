# Architecture

Agreed on 29 December 2026 after two debate rounds between Claude and GPT, backed by the small tests in `docs/evidence`.

## Parts

| Part       | Choice                                                                                      |
| ---------- | ------------------------------------------------------------------------------------------- |
| Language   | TypeScript, pnpm workspace, Node 24                                                         |
| Agent      | Command-line program, `node-pty`, always starts a new shell                                 |
| Terminal   | `@xterm/xterm` 6 in the browser, `@xterm/headless` 6 on the agent                           |
| Connection | WebRTC data channel, `node-datachannel` 0.33.7 provisionally, `werift` as fallback          |
| Pairing    | `jose` 6.3.1                                                                                |
| Signalling | Cloudflare Durable Object per room, behind a small interface; a local Node server for tests |

M0 uses a WebSocket on `127.0.0.1` instead of WebRTC. The terminal page talks to a transport interface so the connection can change without changing the page. STUN comes first. A TURN relay is planned and tested in M2; this `node-datachannel` build rejects TURN over TCP and TLS on the agent side.

## Messages

`packages/protocol` is the only definition.

- Text frames are JSON control messages. Unknown types and extra fields are rejected.
- Binary frames from the agent are raw terminal output.
- Binary frames from the browser are input: a 4-byte big-endian epoch, then raw bytes.
- A frame is at most 16 KiB.
- `seq` counts the ordered stream events, which are output frames and `size` messages. A grant carries the current `seq`; each later stream event adds one. `ack` is cumulative and sent from xterm's write callback.
- Every grant has a new epoch. The agent ignores input, resizes and acks from an older epoch.
- `hello` names the pairing method and version. An unknown method is refused, never replaced by a weaker one. M0 knows only `loopback`.
- `denied` means the owner said no. The agent sends it only after a valid invitation, then closes. A wrong, used or expired invitation gets no message.

## Rules for the stream

- The agent alone decides permissions and validates every frame.
- PTY output stays as raw bytes (`encoding: null`).
- The agent pauses the PTY when too much output is unacknowledged.
- Output and resizes stay in one order.
- Pastes stay together. Viewers cannot send input or resize.

## Pairing by link (M1)

The link is `https://<origin>/#v1.R.K`, also shown as a QR code. R is a 128-bit room, K a 256-bit secret, valid for 5 minutes. The page removes the fragment at once and keeps K only in memory.

Messages are compact JWE with exactly `alg=dir` and `enc=A256GCM`. Other algorithms, compression, unexpected headers and oversize messages are refused.

1. Agent A registers R with an encrypted challenge `{v,r,role:"agent",kind:"challenge",a}`. Hosted challenges also carry the pinned HTTPS `origin`.
2. Browser B decrypts it, checks the page origin in hosted mode, creates attempt `b`, gathers and filters ICE candidates using the [pairing settings](HOSTING.md#pairing-settings-for-the-future-trial) and sends an encrypted offer `{v,r,role:"browser",kind:"offer",a,b,sdp}`.
3. A validates the offer and atomically reserves the invitation for the first valid offer. A second browser sees that the link is in use and gets no code.
4. A sends an encrypted answer `{v,r,role:"agent",kind:"answer",a,b,offerHash,sdp}`, where `offerHash` is the SHA-256 of the offer SDP.
5. Both check the DTLS fingerprints. B sends `ready` with both challenges. A verifies them on the reserved channel.
6. Only then does A generate a fresh, uniformly random four-digit code (including leading zeros) and send it only over that channel. B displays it. Outside the shared terminal, the Mac asks the owner to enter the code shown on their own phone. The Mac never displays the expected code.
7. After one correct entry, ask for view or type. Deny by default and prefer view when allowed. Recheck the reservation, channel and deadlines before granting access. Only after both checks succeed may A consume the invitation, close signalling, discard K and start a shell, send output or accept input.

A mismatch, refusal, disconnect during approval, 60 seconds without completing approval or invitation expiry burns the reservation and invitation. Ignore late answers. Never transfer approval or a code to a new offer. Start over with a fresh link.

The code checks which browser the owner is looking at. Device labels are unverified. A shared QR secret cannot independently identify the Mac to the phone. Keep the QR private. M0 keeps its local prompt.

A wrong secret fails silently: no prompt, no shell. Invalid attempts do not consume the invitation. Replays are refused. Size, rate, room and IP limits apply.

## Reload and reconnect (M2)

- The agent keeps an in-memory ordered journal of raw output and resizes from shell creation, up to 8 MiB.
- A terminal that survived resumes from its last acknowledged `seq`.
- A reloaded page replays from the beginning with input and automatic replies off, and turns input on only after acknowledging the catch-up.
- Input is never replayed.
- Reconnect tickets are single-use, rotate, live in `sessionStorage` and allow 60 seconds.
- On overflow the shell keeps running and the page says that reload recovery is off.

Serialised screen snapshots were rejected: tests lost incomplete escape sequences, scroll regions, saved cursor and origin mode.

## Both people typing (M3)

Exactly one terminal owns the size and the automatic replies, fixed when the session starts.

- With a visible Mac terminal, that terminal owns both. The headless copy observes silently and the browser forwards only explicit keys, paste and composition.
- Without one, the headless terminal answers and one designated browser sets the size.

## Short code (M4)

A typed code alone is weak, so it uses numeric comparison: a non-secret room code, a committed ephemeral key exchange, and a 6-digit check number the owner types from the browser into the Mac. The expected number stays hidden, each handshake gets one attempt and there is no bypass. It needs a reviewed implementation and a separate security review. The link and QR stay.

## Known limits

- `node-pty` 1.1.0 installs `spawn-helper` without execute permission, so it needs a check, a fix and an install test.
- Ending a shell cannot guarantee that every child process ends.
- Browser crypto needs HTTPS or localhost, so trying M1 on a phone needs a hosted page.
- The WebRTC tests ran inside one process. A real browser, two networks and a real phone are untested.
