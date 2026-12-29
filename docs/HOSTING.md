# M1 phone trial

Use one Cloudflare Worker on the Free plan for the owner's phone trial. Expected hosting
cost is **US$0** within the shared account limits. No domain purchase is needed.
This is a proposal only. Hosting needs the owner's approval and the pairing checks in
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
- Rate-limit connections and room creation before allocating a room. Bind the Worker to
  one [SQLite-backed Durable Object class](https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/)
  with one instance per room. Forward only bounded encrypted signalling messages between
  the two sockets. Keep room state in memory, close on completion or after five minutes,
  and fail closed on restart. Do not persist payloads or log room IDs, messages or URLs
  containing credentials.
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
  without resolving names. With no usable candidate, pairing stops. Same-LAN
  devices may need NAT hairpinning, and networks that block UDP may fail.

## Limits and prices

Official rates checked 29 December 2026, in USD. Daily quotas are shared with other
projects on the same account. Exceeding a Free quota can interrupt new pairings.

| Resource                                                                                                                                                                        | Free                                                    | Workers Paid, starting at $5 per account per month                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| [Static assets](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/) and [file limits](https://developers.cloudflare.com/workers/platform/limits/) | Unlimited asset requests, 20,000 files, 25 MiB each     | Unlimited asset requests, 100,000 files, 25 MiB each                                                                                             |
| [Worker](https://developers.cloudflare.com/workers/platform/pricing/)                                                                                                           | 100,000 requests/day, 10 ms CPU per invocation          | 10 million requests and 30 million CPU ms/month, then $0.30 per million requests and $0.02 per million CPU ms                                    |
| [Room compute](https://developers.cloudflare.com/durable-objects/platform/pricing/)                                                                                             | 100,000 requests and 13,000 GB-s/day                    | 1 million requests and 400,000 GB-s/month, then $0.15 per million requests and $12.50 per million GB-s                                           |
| [SQLite](https://developers.cloudflare.com/durable-objects/platform/pricing/)                                                                                                   | 5 million rows read and 100,000 written/day, 5 GB total | 25 billion reads, 50 million writes and 5 GB-month included monthly, then $0.001 per million reads, $1 per million writes and $0.20 per GB-month |

A WebSocket upgrade counts as a Worker request. At the room, each connection counts
once and 20 incoming messages count as one request for billing. Outgoing messages are
free. An ordinary open socket keeps the room billable for its entire lifetime.
Ten rooms active for five minutes each at the documented 128 MB allocation would
use roughly 380 GB-s that day. This estimate assumes continuous use. Cap concurrent
rooms and expire them even if neither peer disconnects.

## Owner steps after approval

1. Choose a Cloudflare account on Workers Free, secure it with MFA and reserve a dedicated
   subdomain. Check remaining account quotas. Keep paid upgrades and automatic deploys off.
2. Authorize a local deployment of the reviewed build with the room binding. Restrict
   public access to the chosen origin, disable alternate preview and version URLs, and
   check that request logging and tracing do not collect sensitive fields. Keep deployment
   credentials off pull request runners.
3. Verify headers, expiry, denial, replay protection and revocation with fixed text first.
   Check that wrong-origin browsers fail, inspect logs for leakage and test a real phone
   on a second network. Only then enable approved terminal trials.
4. **To stop**, revoke on the Mac and stop the agent first. A live peer connection can
   survive removal of signalling. Disable the [public route](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/)
   in the dashboard and deployment configuration. Separately disable any
   [version URLs](https://developers.cloudflare.com/workers/versions-and-deployments/version-urls/),
   previews, deployment URLs and custom routes. Verify the phone can no longer load the
   page or open a new room, then revoke deployment access. Leave the Worker disabled.

## Alternative

One [Render web service](https://render.com/docs/web-services) could serve the bundle
and run a single Node WebSocket relay with in-memory rooms. This keeps the local server
design simple. [Render Free](https://render.com/docs/free) includes 750 instance hours
per workspace per month and shares bandwidth and build allowances. It sleeps after
15 idle minutes and can take about a minute to wake. That uses a fifth of a five-minute
invite, and a restart drops every room. Prefer Cloudflare for occasional phone use.
