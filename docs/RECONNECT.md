# Local recovery for the terminal page

The page opts in on the first loopback WebSocket. Without the extra field, the Mac still stops the shell when the socket closes. The original invitation cannot reconnect. The wire definitions and `resumeProof` are in `packages/protocol/src/messages.ts`.

## First connection

Generate a fresh ECDSA P-256 key pair with Web Crypto. Keep the non-extractable private CryptoKey in IndexedDB under a fresh per-terminal identifier held in sessionStorage. If persistence fails, use the original hello without recovery. All binary fields in JSON use unpadded base64url.

1. Add `resumeKey` to the existing `{t:"hello",v:1,method:"loopback",invite}`. It holds the 65 bytes from `exportKey("raw", publicKey)`.
2. After local approval the Mac sends the usual grant, then `{t:"ticket",ticket}`. Keep only the newest ticket in sessionStorage. Never put it in a URL, log, or terminal output.
3. For an intentional Disconnect send `{t:"leave",epoch}` before closing and clear saved state. The first socket loss starts a single 60-second recovery window. Proof, replay and further losses all share that deadline. The Mac stops the shell unless it receives the final acknowledgement and sends the new grant before expiry. Only a later loss after a completed return starts a new window. Stop, revoke, and shell exit invalidate all outstanding attempts immediately.

## Returning

1. Open a fresh socket on the same origin at `/terminal`. Send `{t:"resume",v:1,ticket,seq}`. For an intact terminal use its last acknowledged sequence. The Mac requires the same cursor. For a fresh screen use `seq:null`. If an acknowledgement was lost or the screen advanced beyond it, discard that screen and request a full replay with null. Never resend input.
2. On `{t:"challenge",nonce}`, sign `resumeProof(location.origin, nonce, ticket, seq)` with Web Crypto ECDSA and SHA-256. Send `{t:"proof",signature}` with the raw 64-byte signature within five seconds of opening. The Mac verifies the proof and checks the cursor and deadline before rotating the ticket atomically. A refused cursor leaves the original ticket and deadline intact. Invalid proofs get no explanation. Save the replacement immediately, even during replay. If the replacement is lost the old ticket stays invalid.
3. On `{t:"replay",epoch,seq,through,cols,rows}` keep input, resizes, queued pastes and automatic replies off. Start at the given size and cursor. Apply raw binary writes and `size` events in order. Count only those events. Send cumulative `{t:"ack",epoch,seq}` as xterm finishes writes and resizes. Acknowledge even an empty replay. The Mac limits outstanding traffic to a window of 256 KiB or 512 events.
4. Wait for a fresh `grant` after acknowledging `through`. Only its new epoch can type, and only in type mode. A change to view while disconnected or replaying applies immediately and persists across returns. Discard callbacks and unsent frames from the old socket.
5. On `{t:"reload-off"}` tell the user that reloading will lose recovery. The 8 MiB memory limit includes two bytes per event and four more per resize. Overflow discards history. The shell continues and an intact terminal can still catch up from its acknowledged cursor. A fresh screen cannot restore a partial history. After valid proof, an unavailable full reload gets `reload-off` and closes. An intact screen can still retry with the same ticket before the original deadline.

A copied ticket alone cannot authorize access. Compromised same-origin code could also use the stored signing key. Clear both records on final exit and expire orphaned records. No key, ticket, input or journal belongs in analytics.

## Proposed WebRTC follow-up for review

Keep the original room and invitation burned. On the verified, approved data channel, register the browser key and deliver a separate one-use room, fresh signalling secret and ticket. On loss the Mac opens that room for at most 60 seconds. Require authenticated offers and answers, fresh nonces, the pinned origin, both verified DTLS fingerprints and a proof bound to this new transcript and cursor before replay. Rotate all three values on successful return. Never transfer access to another offer or fall back to invitation approval.

Review races between two returning tabs, replayed offers, stolen storage, signalling denial of service, and failure between rotation and receipt. Fail closed on an ambiguous handoff. The signalling operator still sees timing and addresses. This proposal has no implementation yet.
