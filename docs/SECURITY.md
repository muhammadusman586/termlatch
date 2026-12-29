# Security

A mistake here gives someone a shell on the owner's Mac, so the agent treats everything it receives as hostile.

## Rules

- No shell reachable from the network before M1 pairing passes its tests.
- No shell and no prompt before a valid invitation; no input before explicit approval.
- Deny is the default answer, and view-only is the default mode from M1.
- Invitations are random, single-use and short-lived. They never appear in server requests or logs.
- Terminal contents, secrets and link fragments are never logged or sent to analytics.
- The page has its own origin, a strict content security policy, bundled dependencies and no third-party scripts.
- Dependencies are pinned.

## What we do not claim

- The pairing protocol and the chosen `jose` version have no independent audit that we know of.
- Whoever controls the server that delivers the web page could change the page and take over a session. End-to-end encryption does not solve that.
- An approved person who can type has everything the owner's account has.
- Other programs already running as the owner on the Mac are out of scope.

## Threats by milestone

These are release checks. Each milestone keeps the protections of the previous ones.

### M0 · Local terminal

A hostile website or another local user may try to connect to the listener. Bind only to
`127.0.0.1`, check the exact Host and browser Origin, then verify a single-use invitation
before prompting outside the PTY. Require approval before starting the shell. Reject stale
epochs and viewer input at the agent. A local client can forge HTTP headers, so the
invitation and approval remain essential. Stopping the PTY can leave child processes alive.

### M1 · Phone pairing

A signalling operator can drop, delay or replay offers. Require authenticated messages
bound to this room, role, attempt and offer, verify the actual DTLS peer against the
approved description and accept ready only on that channel. Recheck expiry at grant.
Limit room creation and traffic. Revoke locally by closing the channel and invalidating
the grant. Signalling still exposes timing and network addresses.

**Open risk before release** — [#21](https://github.com/muhammadusman586/termlatch/issues/21).
Someone else who saw the QR can win the reservation just as the owner scans. The Mac
cannot identify the intended phone from a label. Require an independent check on the
intended phone tied to the exact reserved channel before releasing even view-only output.
A denied, expired or disconnected attempt must never transfer approval. A compromised
page can still steal the link or falsify what the phone displays.

### M2 · Reconnect and replay

A stolen ticket could restore access. Rotate it atomically on use, bind it to the session
and mode, expire it after 60 seconds and revoke the whole chain on stop. Keep the 8 MiB
journal in memory only. Disable input and automatic replies during replay and discard
history on termination. A compromised origin can read session storage and a relay can
observe connection metadata.

### M3 · Shared typing

A viewer or former writer may send input, resize or trigger terminal replies. Check the
current role and epoch on every frame. Keep one owner for size and automatic replies.
Keep approval and revocation controls outside the shared terminal. A current writer can
still run arbitrary commands as the owner, and viewers can copy visible secrets.

### M4 · Short code and installer

An impostor may know the room code. Require a reviewed exchange and one local number
check per attempt, rate-limit retries and refuse fallback or a skipped check. A malicious
package can run during installation. Review pinned sources and native binaries and test
a clean install. Mistaken confirmation and compromised publishers remain risks.

### M5 · Unattended access

A lost enrolled device or compromised updater could regain a shell without the owner
present. Require separately reviewed local enrolment, a pinned client, protected device
keys, revocation that terminates active sessions and a tested way to disable autostart.
Keep unattended mode off by default. A stolen unlocked device can act until revoked.

## Dependency review

[Dependabot](https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference)
proposes weekly workspace and action updates in separate groups. Security updates get
their own groups when enabled. Review changed lockfile sources, install scripts, native
helpers and action commits. Only Plum merges. A green build cannot vouch for a publisher.
