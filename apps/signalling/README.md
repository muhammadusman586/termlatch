# Local signalling

From the workspace root on Node 24, run the Worker in Miniflare with a SQLite-backed Durable Object class. No account or credentials are needed.

```sh
pnpm install --frozen-lockfile
pnpm --filter @termlatch/signalling dev
```

Use the printed loopback origin for both clients. Upgrade to WebSocket on `/signal` with that exact HTTP Origin. No query string. This local command serves only signalling. The [phone trial](../../docs/HOSTING.md) adds the built page and defaults to off. Press Ctrl+C to stop it.

## Exchange for #8

The shared types and parser are in `@termlatch/protocol`. Frames are strict JSON text up to 16 KiB including the envelope. Room IDs are 16 random bytes encoded as unpadded base64url. Send the room only in the first frame, within five seconds.

1. The Mac sends `register` with `v: 1`, `room` and `body` containing the encrypted challenge. Wait for `registered` before sharing the link.
2. The browser sends `join` with `v: 1` and `room`. It receives `challenge` with the opaque body. A competing browser gets `busy` and a close.
3. The browser has 30 seconds to send `offer` with its encrypted body. The Mac must validate it. For an invalid offer the Mac sends `reject`, which releases that candidate. An identical offer cannot be retried in this room.
4. The Mac sends `answer` with its encrypted body to lock the reservation. Once an offer is forwarded, disconnecting either side ends the room unless the Mac explicitly rejects the offer first. Close signalling when pairing finishes.

The relay checks only the outer compact envelope shape. The peers must authenticate and validate the contents, enforce invitation freshness and verify the channel. The #21 code travels on the verified channel only. Keep keys, terminal traffic and the code out of signalling.

## Limits

Each room lasts at most five minutes and accepts up to five candidates. Each socket accepts up to eight frames. Room state, replay history and rate counters are in memory. Losing the runtime disconnects the peers. Discard the link and create a fresh room after any restart.

One named Durable Object handles all upgrades, including those from different Worker instances. It accepts 32 concurrent sockets and eight live rooms. Each IP gets 60 upgrades and 12 registrations per minute. It tracks up to 64 recent registrations and 256 IPs. Unknown joins create no rooms. Closing a room frees its slot but blocks reuse of its ID for the remainder of five minutes.

Run `pnpm exec vitest run apps/signalling/test` from the workspace root. The tests build the real page, exercise the Worker with Miniflare on loopback, inspect SQLite and captured logs for leaks, and switch off both routes. They check expiry with a shortened runtime deadline and a simulated clock at the full five-minute boundary.
