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
