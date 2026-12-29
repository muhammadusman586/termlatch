# M1 phone trial

Use one Cloudflare Worker on the Free plan for the owner's phone trial. Expected hosting
cost is **US$0** within the shared account limits. No domain purchase is needed.
The checked-in trial is off. Hosting needs the owner's approval and the pairing checks in
[#21](https://github.com/muhammadusman586/termlatch/issues/21) before real terminal use.

## What runs where

- Serve the reviewed browser bundle as static assets on a dedicated HTTPS
  [workers.dev origin](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/).
  Bundle scripts locally, apply a strict CSP to the actual asset responses, and use no
  analytics, third-party scripts or service worker. The operator can replace this page
  and thereby read a session.
- Open a same-origin WebSocket on a fixed path. Send the random room ID in the first
  bounded message. Keep the [fragment](https://developer.mozilla.org/en-US/docs/Web/URI/Reference/Fragment)
  out of requests and remove it immediately. The key stays on the two devices.
- Route all upgrades to one named SQLite-backed Durable Object. A single instance can
  enforce the same cap across Worker instances without a database of room IDs. It admits
  at most 32 sockets, eight live rooms, 60 opens and 12 registrations per IP per minute.
  Each room has its own in-memory state. A join never creates a room. Both sockets close
  on completion or after five minutes even when idle. A restart drops rooms and resets
  the counters. Discard outstanding links. No payloads or identifiers go to storage.
- The Worker runs before every asset, including navigation requests. It pins the
  host and HTTPS origin, allows scripts only from that origin and connects only to
  its WSS `/signal`. Inline styles support xterm. No inline scripts or eval.
  Request logging, tracing, previews and the public route default to off.
- The Mac retains approval, the shell and revocation. Terminal traffic goes directly over
  WebRTC. If direct connectivity fails, stop the trial on that network. M2 relay costs
  are outside this estimate.

## Pairing settings for the future trial

With `TERMLATCH_HOSTED_ORIGIN` unset, the Mac WebRTC command accepts only
`http://127.0.0.1:<port>`, binds ICE to loopback and uses no STUN server.
For a hosted trial, the owner must set that variable to one canonical HTTPS
origin and pass the same origin as the command's argument. Use a lowercase DNS
name, an optional non-default port and no trailing slash, credentials, path,
query or fragment. Unset the variable to return to loopback. This setting
does not enable hosting on the local Worker.

The Mac opens `wss://<host>/signal` with the pinned Origin and normal TLS checks.
The browser uses its own page origin and requires the same origin in the
encrypted challenge before gathering ICE. Both devices contact the single
`STUN_SERVER` in `packages/pairing/src/network.ts`. There is no TURN fallback.

- The host sees each connecting IP address and the signalling service sees
  room IDs, timing and encrypted messages. The STUN service sees each device's
  source IP and UDP port. DNS resolvers can see the service names.
- Before code approval, the peer with the link can see public interface and
  NAT-mapped IP addresses and UDP ports in encrypted SDP and connectivity
  checks. Keep the link private. The page itself can read the fragment.
- Each description allows at most 32 candidates of up to 512 characters each.
  Hosted pairing exchanges numeric UDP host and server-reflexive candidates.
  It removes related addresses, omits private, link-local, loopback and mDNS
  names from outgoing candidates, and rejects those destinations on receipt
  without resolving names. With no usable candidate, pairing stops. The filter also excludes
  the special-purpose blocks in the IANA [IPv4](https://www.iana.org/assignments/iana-ipv4-special-registry/iana-ipv4-special-registry.xhtml)
  and [IPv6](https://www.iana.org/assignments/iana-ipv6-special-registry/iana-ipv6-special-registry.xhtml)
  registries, including special anycast services.

**Same Wi-Fi limit.** Hosted pairing does not share private LAN candidates.
A phone on the same Wi-Fi may fail when the router cannot send traffic back
through its own public address (NAT hairpinning). Networks blocking UDP may
also fail. There is no automatic fallback to LAN addresses.

## Limits and prices

Official rates checked 29 December 2026, in USD. Daily quotas are shared with other
projects on the same account. Exceeding a Free quota can interrupt new pairings.

| Resource                                                                                                                                                                        | Free                                                    | Workers Paid, starting at $5 per account per month                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| [Static assets](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/) and [file limits](https://developers.cloudflare.com/workers/platform/limits/) | Unlimited asset requests, 20,000 files, 25 MiB each     | Unlimited asset requests, 100,000 files, 25 MiB each                                                                                             |
| [Worker](https://developers.cloudflare.com/workers/platform/pricing/)                                                                                                           | 100,000 requests/day, 10 ms CPU per invocation          | 10 million requests and 30 million CPU ms/month, then $0.30 per million requests and $0.02 per million CPU ms                                    |
| [Room compute](https://developers.cloudflare.com/durable-objects/platform/pricing/)                                                                                             | 100,000 requests and 13,000 GB-s/day                    | 1 million requests and 400,000 GB-s/month, then $0.15 per million requests and $12.50 per million GB-s                                           |
| [SQLite](https://developers.cloudflare.com/durable-objects/platform/pricing/)                                                                                                   | 5 million rows read and 100,000 written/day, 5 GB total | 25 billion reads, 50 million writes and 5 GB-month included monthly, then $0.001 per million reads, $1 per million writes and $0.20 per GB-month |

Count each asset request against the Worker quota because the Worker applies the
headers. Each upgrade also calls the relay. Its ordinary WebSockets keep one object
active even with several overlapping rooms. At 128 MB, five minutes of activity
costs about 38 GB-s. Quotas can still be exhausted by traffic or other projects.

## Local check

On Node 24, run `pnpm install --frozen-lockfile`, `pnpm check` and `pnpm build` at
the root. The Worker tests use the built page and simulate HTTPS on loopback.
With Wrangler installed, check packaging from `apps/signalling` with
`wrangler deploy --dry-run --config wrangler.json`. No account is needed.

## Owner checklist

1. Approve hosting separately. Choose a Free account with MFA, check remaining
   quotas and reserve a dedicated workers.dev subdomain. Keep automatic deploys off.
2. Before real pairing, integrate the M1 browser transport and allow only the reviewed
   HTTPS origin in `startMac` with the same Origin on WSS. Review non-loopback ICE
   and run the [M1 approval tests](PLAN.md#m1-approval-test). The current page and
   Mac are still for local use.
3. For an approved release, use a local copy of `apps/signalling/wrangler.json`
   beside the original. Set `vars.TRIAL_ORIGIN` to the exact HTTPS origin without
   a trailing slash and `workers_dev` to true. Keep `preview_urls` false. Deploy
   only the reviewed build from the owner's machine. Keep credentials out of CI.
4. Verify headers, wrong-origin refusal, idle expiry, denial, replay and revocation
   with fixed text first. Verify that logs and traces stay off and alternate version,
   preview and custom URLs cannot serve the page. Test a phone on a second network
   before allowing a terminal.

## Switch off

Revoke on the Mac and stop the agent first. A direct connection can survive removal
of signalling. Clear `TRIAL_ORIGIN` to return 503 for the page, individual files and
new upgrades. This is the switch tested in Miniflare. Disable the public route in
the dashboard and restore `workers_dev: false`. Check alternate URLs too, verify
from the phone that no page or new room opens, then revoke deployment access.

## Alternative

One [Render web service](https://render.com/docs/web-services) could serve the bundle
and run a single Node WebSocket relay with in-memory rooms. This keeps the local server
design simple. [Render Free](https://render.com/docs/free) includes 750 instance hours
per workspace per month and shares bandwidth and build allowances. It sleeps after
15 idle minutes and can take about a minute to wake. That uses a fifth of a five-minute
invite, and a restart drops every room. Prefer Cloudflare for occasional phone use.
