# Mac agent

Use Node 24 and pnpm 10. From the workspace root, install dependencies and build the web page in `apps/web/dist` first. The page comes from #2.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @termlatch/agent start
```

The command prints a private link in the launching terminal and asks macOS to open it. Keep that terminal open. The link works on this Mac for five minutes. The first valid request consumes it, even if you decline.

- Enter `view` to allow output only.
- Enter `type` to allow typing and resizing. The new shell has your account's permissions.
- Enter anything else, press Return or wait 60 seconds to deny.

Press Ctrl+C in the launching terminal to disconnect. Access ends immediately. Disconnect in the page does the same. If the page closes or loses its connection, the shell waits 60 seconds for that page to come back, then stops. The agent hangs up the shell so it can end ordinary background and suspended jobs, then forces the shell to exit after 750 ms if needed. Jobs detached with `nohup` or `disown` can keep running. Custom signal handlers and shell settings can also let children survive. Start the command again for a new link.

## Tests

Run `pnpm check`. The integration tests run the prompt inside a PTY with a temporary page, isolated shell startup files and a WebSocket client.

For browser automation, start `node apps/agent/src/cli.ts --no-open` under a PTY from the workspace root. This suppresses the browser launch only. Read the link in memory, navigate to it and wait for the approval prompt before writing `type\r` or `view\r`. Never record the PTY, link or terminal contents.

The agent serves bundled scripts only. Inline style rules support xterm's dynamic styles. HTTP navigation requires the exact host and checks Origin when present. The WebSocket upgrade requires both headers and the exact path `/terminal`.

## WebRTC on loopback

The separate WebRTC entry point accepts a trusted local signalling origin. Run `node apps/agent/src/rtc.ts http://127.0.0.1:PORT` with the actual port. The signalling development server alone has no terminal page. Use `pnpm test:pairing` for the complete loopback test with a browser client and a real shell.

The Mac asks for the four digits shown on the intended browser, then asks you to choose view or type. Only a confirmed, approved channel can start the shell. Ctrl+C on the Mac revokes the grant. The link cannot be reused. Bytes already delivered to the browser cannot be recalled.

Programmatic callers use `startRtcTerminal`. Its handle exposes `viewOnly()` to downgrade typing, `revoke()` to stop both directions immediately and `done` to observe shutdown. Each grant increments the epoch within the channel and preserves the terminal size and stream position. There is no reconnect or permission upgrade.
