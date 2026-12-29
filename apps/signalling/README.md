# Local signalling

From the workspace root on Node 24, run the Worker in Miniflare with a SQLite-backed Durable Object class. No account or credentials are needed.

```sh
pnpm install --frozen-lockfile
pnpm --filter @termlatch/signalling dev
```

Use the printed loopback origin for both clients. Upgrade to WebSocket on `/signal` with that exact HTTP Origin. No query string. The service has no shell, page, public route or deployment script. Press Ctrl+C to stop it.

## Exchange for #8

The shared types and parser are in `@termlatch/protocol`. Frames are strict JSON text up to 16 KiB including the envelope. Room IDs are 16 random bytes encoded as unpadded base64url. Send the room only in the first frame, within five seconds.

1. The Mac sends `register` with `v: 1`, `room` and `body` containing the encrypted challenge. Wait for `registered` before sharing the link.
2. The browser sends `join` with `v: 1` and `room`. It receives `challenge` with the opaque body. A competing browser gets `busy` and a close.
3. The browser has 30 seconds to send `offer` with its encrypted body. The Mac must validate it. For an invalid offer the Mac sends `reject`, which releases that candidate. An identical offer cannot be retried in this room.
4. The Mac sends `answer` with its encrypted body to lock the reservation. Once an offer is forwarded, disconnecting either side ends the room unless the Mac explicitly rejects the offer first. Close signalling when pairing finishes.

The relay checks only the outer compact envelope shape. The peers must authenticate and validate the contents, enforce invitation freshness and verify the channel. The #21 code travels on the verified channel only. Keep keys, terminal traffic and the code out of signalling.

## Limits

Each room lasts at most five minutes and accepts up to five candidates. Each socket accepts up to eight frames. Room state, replay history and rate counters are in memory. Losing the runtime disconnects the peers. Discard the link and create a fresh room after any restart.

Each local Worker instance accepts 32 concurrent sockets, 60 upgrades per IP per minute and 12 registrations or first room lookups per IP per minute. It tracks up to 64 room IDs and 256 IPs. A room's Durable Object arbitrates access across instances. The admission counters are local to each instance. Revisit distributed quotas and the origin policy before hosting.

Run `pnpm check` for local WebSocket tests, a shortened expiry in the runtime and a simulated clock at the full five-minute boundary.
