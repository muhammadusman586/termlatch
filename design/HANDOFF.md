# The long cord: handoff

For Pixel, issue #6. The owner chose this direction on 29 December 2026. It is matched to the page in PR #24 and the agent in PR #23.

```sh
node design/serve.mjs
```

`http://127.0.0.1:4910/` shows every state. Each picture opens the working version. Values live in `design/cord/cord.css`, the cord in `design/cord/cord.js`. The shell is a sample, so take the look and the cord, not `design/shared/core.js`.

## What to build when

| When | What                                                                                                        |
| ---- | ----------------------------------------------------------------------------------------------------------- |
| M0   | Connecting, waiting, denied, link used, link missing, typing, looking, disconnect, ended, lost. Both themes |
| M1   | Phone pairing, in [PAIRING.md](PAIRING.md). The QR code is printed in the terminal, so no start page        |
| M2   | Phone key row, "Plug back in" for 60 seconds, the lost output notice                                        |

M0 still needs the narrow layout, because a window on the Mac can be narrow. Do not show M1 or M2 parts early: M0 cannot reconnect.

## States

"Shut" means the port has a metal cover and cannot be used.

| Page state                    | Headline                   | Text                                                                                                                             | Cord                                 |
| ----------------------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| `connecting`                  | Reaching your Mac.         | If this takes more than a few seconds, check that the command is still running.                                                  | Plug held up, no port                |
| `waiting`                     | Almost plugged in.         | Answer in the terminal window where you ran the command. This page opens by itself. No answer within a minute counts as no.      | Plug hovers under an open port       |
| `denied`                      | Your Mac said no.          | Someone answered no, or nobody answered within a minute. No shell was opened.                                                    | Plug lies down, port shut            |
| `lost`, not granted, `closed` | This link no longer works. | It was used already, it is more than five minutes old, or the command has stopped.                                               | Cord too short to reach, port shut   |
| `no-invite`                   | The link is missing.       | Open the full link your Mac printed. Reloading this page drops it, because each link works once.                                 | Only the plug shows at the left      |
| `connected`, `type`           | Typing                     |                                                                                                                                  | In Type                              |
| `connected`, `type`, held     | Looking only               |                                                                                                                                  | In Look, Type open                   |
| `connected`, `view`           | Looking only               |                                                                                                                                  | In Look, Type shut                   |
| `ended`                       | The shell ended.           | It exited with code N. / It was stopped by signal N. / The shell stopped. Then: Run the command again on your Mac for a new one. | Lies by the ports, both shut         |
| disconnected by you           | You unplugged.             | That stopped the command too. Run it again on your Mac when you want back in.                                                    | Lies by the ports, both shut         |
| `lost`, granted               | The cord came out.         | Connection lost. This terminal is no longer live. Run the command again on your Mac for a new link.                              | Pulled far back, both shut           |
| `lost`, `invalid`             | Disconnected to be safe.   | The page received something it did not understand. Run the command again on your Mac for a new link.                             | As `lost`, by whether it was granted |

- Show `connecting` only after 300 ms, so it does not flash.
- The waiting card repeats the agent's real question. If Rune changes the wording in `cli.ts`, change it here too. In the page the words `type`, `view` and `return` are labels, not buttons. They are clickable only in the prototype.
- `ended`, disconnected and `lost` after a grant keep the last screen. A panel opens between it and the lip.
- Keep the whole description in the page's `role="status"` element and in `document.title`.

### New behaviour, not in PR #24

1. **Disconnect.** A button in the lip, or pulling the plug more than 95 px from both ports. It asks once: "This stops the shell", Disconnect, Stay. Closing the socket ends the command. It needs its own state, so it does not read as a lost connection. On a narrow page the question is a strip, see [PAIRING.md](PAIRING.md).
2. **Looking by choice.** After a `type` grant the plug can move to Look and back. This only stops input in the page. The Mac still allows typing, so never describe it as a permission.
3. **Leaving the terminal by keyboard.** Tab belongs to the shell, so Ctrl+Shift+L moves focus to the lip. Say so in the terminal's `aria-description`.

For 2, do not use `disableStdin`: it also stops the terminal's automatic replies, which programs wait for. Tested in xterm 6.0.0:

- Call `terminal.textarea.blur()`, then set `terminal.textarea.disabled = true`. Without `blur()` one more key gets through.
- While `terminal.modes.mouseTrackingMode` is not `none`, stop `mousedown`, `mouseup`, `mousemove` and `wheel` on the container in the capture phase. Otherwise clicks still reach the program.
- Keep sending resizes.

If you type while looking, a strip covers the top of the terminal for 4 seconds. After a `view` grant: "Your Mac allowed looking only. Run the command again to choose typing." By choice: "Nothing was sent. Plug into Type first." It must cover, not push, or the shell is resized twice.

## Type

| Use         | Font                        | Desktop                                         | 760 px and narrower |
| ----------- | --------------------------- | ----------------------------------------------- | ------------------- |
| Headline    | M PLUS Rounded 1c, 800      | `clamp(46px, 6.6vw, 92px)`, line 0.98, -0.035em | 50px                |
| Panel title | M PLUS Rounded 1c, 800      | 27px, line 1.15                                 | 27px                |
| Text        | M PLUS Rounded 1c, 700      | 19px waiting screens, 17px panels               | 17px                |
| State word  | M PLUS Rounded 1c, 800      | 20px                                            | 17px                |
| Terminal    | Termlatch Mono, 400 and 700 | 14.5px                                          | 13px                |

Terminal settings: `lineHeight: 1.2`, `fontFamily: '"Termlatch Mono", Menlo, monospace'`, `minimumContrastRatio: 4.5`. The first pictures had more line space, but that broke the lines of boxes drawn by terminal programs. At 1.2 the gap is about one pixel.

- Load both weights with `document.fonts.load` before `terminal.open`, or xterm measures the wrong font.
- Put the padding on the `.xterm` element, which the fit addon takes into account.
- Type mode fits the terminal to the deck. View mode keeps the size sent by the Mac, 80 by 24 today. Use the largest font size from 14.5px to 20px that fits, in half pixels. If it does not fit, scroll sideways inside the deck.
- When a panel opens, the grid keeps its size. Align it to the bottom so the last lines stay visible.

## Colours

Follow `prefers-color-scheme`, including while the page is open. There is no switch in M0. The terminal stays dark in both themes.

| Name                    | Light                  | Dark                   |
| ----------------------- | ---------------------- | ---------------------- |
| Field, top to bottom    | `#c9b9fb` to `#b6a2f4` | `#3a2569` to `#2c1a54` |
| Text on field           | `#1f1038`              | `#f3edff`              |
| Deck                    | `#20123a`              | `#160b2a`              |
| Lip, its top edge       | `#2f1d52`, `#4a3377`   | `#24143f`, `#55407f`   |
| Panel and keys          | `#f5f0ff`              | `#5a4391`              |
| Text on them            | `#1f1038`              | `#f8f4ff`              |
| Key edge                | `#9a86d8`              | `#22123f`              |
| Cord and cursor         | `#ff4d1f`              | `#ff4d1f`              |
| Text on the cord colour | `#1f0a02`              | `#1f0a02`              |

Terminal theme, the same in both except `background`, which is the deck colour:

```js
{
  foreground: "#ece6fb",
  cursor: "#ff4d1f",
  cursorAccent: "#1f0a02",
  selectionBackground: "#5a4391",
  selectionForeground: "#ffffff",
  black: "#3a2a5e",
  red: "#ff9a8a",
  green: "#86e3b1",
  yellow: "#ffd479",
  blue: "#9cc2ff",
  magenta: "#d3b6ff",
  cyan: "#83dff0",
  white: "#ece6fb",
  brightBlack: "#a695cf",
  brightRed: "#ffb8ac",
  brightGreen: "#adf0cb",
  brightYellow: "#ffe3a6",
  brightBlue: "#bdd7ff",
  brightMagenta: "#e4d2ff",
  brightCyan: "#aeecf7",
  brightWhite: "#ffffff",
}
```

When not typing, the cursor is an outline in `#a695cf`.

## Space and shape

| Part             | Desktop                                   | 760 px and narrower                       |
| ---------------- | ----------------------------------------- | ----------------------------------------- |
| Deck             | 14px from the top and sides, 24px corners | Full width, 18px top corners              |
| Cord strip       | 84px below the deck                       | 58px above the deck                       |
| Lip              | 46px, below the terminal                  | 44px, above the terminal                  |
| Ports            | 92px apart, centred                       | 58px apart, on the top edge               |
| Terminal padding | 10px 18px, inside an 8px 10px margin      | 8px 12px                                  |
| Waiting screens  | Two columns, 60px apart, 6vw at the sides | One column, 30px apart, 20px at the sides |

On a narrow page the plug comes from above and the cord from the left, so keyboard and keys stay at the bottom.

## Cord and motion

- One canvas behind the page, `aria-hidden`, with `pointer-events: none`. A separate 64 by 84 px handle follows the plug. Hide the handle when there is nothing to plug.
- The cord is a chain of 34 points pinned at the left edge and at the plug. The coil is drawn around it, back to front.
- On each state change the plug eases to its new place at 20% of the distance per frame, or 60% while held. Drawing stops after 2.6 seconds, so an idle page does no work.
- Letting go within 95 px of a port plugs in. A shut Type port sends the plug back to Look and shows the strip.
- Measured here at double pixel density: about 2 ms per frame in Chromium and WebKit. The speed is tied to a 60 Hz screen. On a faster one, step the chain at a fixed 60 times a second.
- Refused typing moves the state word 6px left and right once, over 0.35s. Nothing else moves.
- **Reduced motion:** settle the cord before the first draw and draw once. No nudge, no transitions. Dragging still works.

## Phone key row, M2

Shown at the bottom while typing: Esc, Tab, Ctrl, ←, ↓, ↑, →. Seven equal keys, 44px high, 5px apart. Ctrl stays down for the next key only and turns orange with `aria-pressed`. Pressing a key must not take focus from the terminal, or the phone keyboard closes: call `preventDefault` on `pointerdown`. Looking hides the row and the keyboard.

## Focus and contrast

- Focus ring: 3px, `#1f1038` on the light field and `#f3edff` on the dark field. On the deck, cards and keys always `#f3edff`, because the dark ring is only 1.2:1 there.
- Typing starts with focus in the terminal. Asking to disconnect moves focus to Disconnect. Esc or Stay returns it to the terminal. Esc goes to the shell at all other times.
- Look and Type are buttons with `aria-pressed`. A Type port shut by the Mac uses `aria-disabled`, so it can still explain itself. After the end both are `disabled`.
- All text in the prototype measured at least 4.5:1, or 3:1 for large text, in every state, both themes, at 1280, 390 and 360 px.
- Terminal colours are at least 6.5:1 on both decks, except `black`, which `minimumContrastRatio` lifts when it is used as text.
- State is always written in words. The cord never carries it alone.

## Security policy

The prototype is served with the agent's policy, except that it may be framed by its own phone preview and has no socket. It ran with no violations in Chromium, Firefox and WebKit.

- **Scripts:** one module file, nothing inline, no `eval`.
- **Requests:** only the page's own files. `connect-src` allows the terminal socket only, so `fetch` for assets would be blocked.
- **Images:** `img-src 'self'` blocks `data:` and `blob:`. The cord is drawn on a canvas and needs neither. Do not export the canvas to an image.
- **Fonts:** three `.woff2` files, already an allowed type in the agent. Keep `assetsInlineLimit: 0`, because `font-src 'self'` blocks fonts inlined as `data:`.
- **Styles:** nothing here needs `'unsafe-inline'`. It is in the policy for xterm.
- **Copy button (M1):** the clipboard needs HTTPS or localhost.

There is no clash as long as these stay true.

## Font licences

Both are SIL Open Font License 1.1. Ship the licence files with the fonts and do not sell the fonts on their own.

| File                                     | Source                        | Licence                  |
| ---------------------------------------- | ----------------------------- | ------------------------ |
| `rounded-700.woff2`, `rounded-800.woff2` | M PLUS Rounded 1c, 12 KB each | `rounded-OFL.txt`        |
| `termlatch-mono.woff2`                   | Cascadia Code, 76 KB          | `termlatch-mono-OFL.txt` |

- "Cascadia Code" is a reserved name, so a cut-down copy may not use it. The file is renamed inside and out. Keep the name Termlatch Mono.
- The Rounded files hold English and basic symbols only.
- Termlatch Mono has Latin, Greek, Cyrillic, boxes, blocks and spinner dots. Chinese, Japanese, emoji and Powerline icons come from system fonts.

## Not tested

A real phone and its keyboard, screen readers, and this design on the real page with a real shell.
