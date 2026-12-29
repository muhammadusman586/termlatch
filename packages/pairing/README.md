# Local link pairing

The two entry points are independent so the page can import the browser code without bundling the native Mac library. The default pairing check ends after a fixed text exchange. The terminal entry points keep the verified channel and close signalling after confirmation.

## Mac

Import `startMac` from `@termlatch/pairing/mac`. Call `startMac(origin, showLink)` with the local signalling origin. The function accepts only HTTP on 127.0.0.1 with a port. Present the private URL once in `showLink`. Never log, persist or forward it to the relay. QR rendering is separate.

The returned handle exposes `stop()` and `done`. Calling `stop()` cancels the invitation, pending prompt and channel. The promise resolves to `view` or `type` only after the phone confirms the fixed text. It resolves to `undefined` on failure.

The default prompt reads from the local TTY without echo. Enter the four digits from the intended phone, then explicitly choose `view` or `type`. Any other input denies access. The two prompts share one minute within the original five-minute invitation. Tests supply scripted answers and must still match the random code.

## Browser

Import `pairPhone` from `@termlatch/pairing/browser`. Call `pairPhone(showCode, abortSignal)` immediately on arrival, before rendering or loading optional resources. It consumes the current URL fragment synchronously, opens the same-origin signalling socket and supplies four digits to `showCode` after channel verification. Clear the display on completion. The promise returns `busy`, `failed`, `view` or `type`. A busy phone gets no code. Device names play no role.

Both peers authenticate the exact gathered offer, including its original line endings. The Mac binds to loopback and removes non-loopback candidates before applying the offer locally. The phone rejects answers containing non-loopback candidates. No STUN or TURN service is configured. This is intentionally limited to one computer.

## Terminal transport

For a local terminal page, pass `connect: (events) => connectTerminal(showCode, events)` to the browser session. Call it before any other code reads or removes the v1 fragment. The transport removes the fragment, handles approval and forwards text and binary frames on the same ordered channel. It deliberately skips the WebSocket open callback and its loopback hello. Clear the code display when the grant arrives or the transport closes. The returned handle provides send, close and a completion promise named done.

The agent supplies the optional fourth argument of `startMac`. This callback receives the approved mode and a channel with send, close and an abort signal. It returns a receiver for terminal frames. Revocation removes the receiver and aborts local delivery synchronously before closing WebRTC. Never retry a failed pairing through the older WebSocket path.

## Checks

Run `pnpm check`, `pnpm build` and `pnpm test:pairing`. The browser suite uses the local Worker with Chromium and WebKit. It injects the browser module into a blank document at that origin without using the product page. Deadline tests advance the Mac clock. Browser and Mac identities are never derived from device labels. A leaked shared QR secret cannot independently authenticate the Mac to a phone.
