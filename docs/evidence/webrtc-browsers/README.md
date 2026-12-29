# WebRTC: real browsers against node-datachannel 0.33.7

Run on one Mac (macOS 27.3.1, Node 24.22.3) with Playwright 1.66.1: Chromium 161.0.8219.4 (headless shell) and WebKit 27.2.

## Run locally

Run `pnpm install --frozen-lockfile`, then
`pnpm --filter ./packages/webrtc-check exec playwright-core install --only-shell chromium webkit`.
Linux also needs the Playwright system dependencies and `lsof`.
Run `pnpm test:webrtc` from the workspace root for all four browser tests.
The three frame tests stay in `pnpm check`.

## What each connection does

1. The browser page creates a data channel, waits for ICE gathering to be `complete`, and POSTs its one offer to a test server on `127.0.0.1`.
2. The agent side (`node-datachannel`, no STUN or TURN servers) sets the offer, waits until its own gathering is `complete`, and returns one answer.
3. Browser sends a fixed text and 64 binary frames of 16384 bytes. Agent answers with a fixed text and 64 binary frames of 16384 bytes.
4. Both sides check the text, the frame count, the order and every byte of every frame (a seeded pattern per direction and index). No shell is attached.

## Results

100 connections per row, each in a fresh browser context, series run in separate processes. Raw numbers: `stability-100.json`.

| Browser  | Agent bound to      | Passed  | Failed | Gather median / max | Open median / max |
| -------- | ------------------- | ------- | ------ | ------------------- | ----------------- |
| Chromium | 127.0.0.1           | 100/100 | 0      | 126 / 165 ms        | 183 / 243 ms      |
| Chromium | all interfaces      | 100/100 | 0      | 125 / 133 ms        | 184 / 318 ms      |
| WebKit   | 127.0.0.1           | 100/100 | 0      | 137 / 245 ms        | 191 / 371 ms      |
| WebKit   | all interfaces      | 100/100 | 0      | 136 / 236 ms        | 196 / 337 ms      |

400 of 400 connections passed; no crash, no corrupted or reordered frame, no timeout.

## Sockets

`sockets.txt` is `lsof` taken while a connection is open (`pnpm --filter @termlatch/webrtc-check sockets`).

- Agent with no `bindAddress`: one UDP socket on `*:port`, reachable from every interface. The answer carries the LAN address.
- Agent with `bindAddress: "127.0.0.1"`: one UDP socket on `127.0.0.1:port` only, and the answer carries only `127.0.0.1`. The library does restrict this. `pnpm test:webrtc` asserts it.
- The browsers cannot be restricted from page code. Chromium opens wildcard UDP sockets (including eight on mDNS port 5353 and two ephemeral ones); WebKit's networking process opens two wildcard UDP sockets and sends from the LAN address as well as from loopback. They offer an mDNS `.local` host candidate instead of an IP, and the agent library resolved it.
- A socket bound to `127.0.0.1` is not reachable from the network, but the browser still listens on all interfaces during the test. This only matters on the test Mac; in use the browser is on another device.

## Verdict

Keep `node-datachannel` 0.33.7 for M0 and M1. No failure appeared, so there is no cause to investigate and no reason to switch to `werift`.

## Not tested

- STUN, server-reflexive candidates and TURN (the test makes no outside connection).
- Two networks, a real phone, Safari itself (Playwright WebKit is not Safari) and headed browsers.
- Several simultaneous connections, long sessions, and frames sent faster than the channel drains.
- Connections with `bindAddress: "127.0.0.1"` are used for the test only; a real agent has to listen on a reachable address.
