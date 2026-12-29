# Pairing a phone: handoff

For Pixel and Rune. The look is the long cord from [HANDOFF.md](HANDOFF.md): same type, colours and spacing, so only the new parts are here. **The owner has not approved these screens yet. Do not build them before that.**

```sh
node design/serve.mjs
```

- `http://127.0.0.1:4910/pairing/`: play the Mac and the phone together
- `http://127.0.0.1:4910/`: every state as a picture, light and dark

The styles are in `cord/cord.css`, the cord in `cord/cord.js`, and the Mac's texts in `pairing/texts.js`. The pairing itself is acted out: take the look and the words, not the logic.

## The page

| State      | Headline                  | Text                                                                                                                                        | Card                                                                                                        | Cord                                                    |
| ---------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Connecting | Reaching your Mac.        | Next, four digits appear here. You type them on your Mac. / If this takes more than a few seconds, check that the command is still running. | None                                                                                                        | Held up, no port                                        |
| Code       | Type this on your Mac.    | In the terminal window where you ran the command. Then press return.                                                                        | Four digits. One try, within a minute. A wrong code ends this link.                                         | 74px under a **shut** port, 100px on desktop            |
| Accepted   | The digits match.         | Answer view or type on your Mac. The terminal then opens here by itself.                                                                    | Your Mac is asking: What may this page do? `view` watch only, `type` run commands as you, `return` no       | Port opens, tip partly in: 40px, 50px on desktop        |
| Connected  | Typing / Looking only     |                                                                                                                                             |                                                                                                             | In Type or Look, as today. No phone key row, that is M2 |
| Failed     | It did not plug in.       | Each link gets one try, and this one is over. No terminal was opened. Look at the terminal on your Mac for the reason.                      | To try again: Run the command again on your Mac, then open the new link.                                    | Lies down, port shut                                    |
| Busy       | This link is taken.       | Another device or tab opened it first, so this page gets no digits and no terminal.                                                         | On your Mac: Press Ctrl+C, then run the command again. Never type digits you cannot see on your own screen. | A grey cord is already in the port. Ours stays short    |
| Revoked    | Your Mac pulled the plug. | The command was stopped there and this screen was cleared. Run it again on your Mac for a new link. State word: Not connected               | Panel, as `ended`                                                                                           | Lies by the ports, both shut                            |

- "Held up" distances run from the bottom of the port to the middle of the plug.
- Show Connecting only after 300 ms.
- `view`, `type` and `return` are labels, not buttons. The answer is given on the Mac.
- A link that is missing keeps today's "The link is missing." `pairPhone` returns `failed` for it, so check the address before calling.
- Do not say or suggest that the page knows which Mac this is.
- Do not add a countdown. The page does not know when the Mac's minute began, and an old link can end sooner.

### The digits

| Part       | Desktop                   | 760 px and narrower, or under 460 px high |
| ---------- | ------------------------- | ----------------------------------------- |
| Key        | 168px high, 20px corner   | 112px high, 16px corner                   |
| Digit      | 116px, weight 800         | 82px, weight 800                          |
| Between    | 12px                      | 8px                                       |
| Key edge   | 10px inside, `--cap-side` | 7px inside, `--cap-side`                  |
| Line below | 19px, weight 700          | 17px, weight 700                          |
| Card       | 26px inside               | 14px inside, 26px at the bottom           |

- Keep zeros at the front: `0472` is a valid code.
- Give the group `role="img"` and the label "Your digits: 0 4 7 2", so a screen reader says single digits. Say it once in the status line too.
- Never put the digits in `document.title`, the address, storage or a log. Remove them from the page as soon as the state changes.

### Clearing the screen

Revoked removes the terminal's contents, not only from view: call `terminal.reset()` or dispose of it. The owner may be stopping a phone they do not hold. The other endings keep the last screen, as today.

## What the page cannot know today

| Need                             | Today                                                 | Ask for Rune                                                                                        |
| -------------------------------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| The digits were accepted         | The page hears nothing until view or type is answered | One small message after the right code. It gives no access                                          |
| The Mac revoked, not a lost line | Both look like a closed connection                    | A last message before closing. If it does not arrive, show "The cord came out." and never guess     |
| Why pairing failed               | One `failed`                                          | Nothing. The Mac says why. Whoever holds the link does not need to know, and might not be the owner |

Until the first message exists, stay on Code and use this text: "In the terminal window where you ran the command. Then answer view or type there."

## The Mac

Plain characters, no colour except the QR code, 80 columns or less. The longest line is 68. All texts are in `pairing/texts.js`.

**With the QR code.** The layout from PR #38 stays: 45 columns by 23 rows, then the link. The words go beside it from row 1, 32 columns at most, and "Or open this private link:" goes on row 22, just above the link. In a small or colourless terminal print the same words, then the link.

```text
Scan this with your phone.

It works once, for five minutes.
Keep it private. Whoever opens
it first can ask to get in.

Next, your phone shows four
digits. Type them here.

Press Ctrl+C here to stop.
```

**Code question**

```text
A device opened the link.
Type the four digits on your phone, then press Return.
You get one try, within a minute.
No digits on your phone? Press Ctrl+C. Someone else opened the link.

Code:
```

**View or type**

```text
The digits match. What may the phone do?

  view   watch only
  type   run commands as you, on this Mac

Anything else means no.
Answer (view or type):
```

**Connected**

```text
Connected. The phone can watch, not type.
Press Ctrl+C here to cut it off.
```

```text
Connected. The phone can run commands as you, on this Mac.
Press Ctrl+C here to cut it off.
```

**Refused**

```text
Refused. The digits did not match.
No shell was opened, and this link is finished.
Run the command again for a new link.
```

The first line changes with the reason:

- Refused. Only view or type lets a phone in.
- Refused. There was no answer in time.
- Refused. The phone disconnected before you answered.

**Revoked**

```text
Revoked. The phone is cut off and its shell has stopped.
Run the command again for a new link.
```

**Other endings**, each followed by "Run the command again for a new link."

- Stopped. No shell was opened, and this link is finished.
- Nobody opened the link within five minutes.
- The phone disconnected. Its shell has stopped.
- The shell has ended.

Two changes this needs in the agent:

1. **Show what is typed.** Both questions hide it today. With one try, a slip you cannot see costs the link. The typed digits are already on the phone and work once, and the Mac still never prints the code it expects. Allow Backspace.
2. **Tell the refusals apart.** `approve` returns the same nothing for all of them.

## Disconnect at 390 px

Not intended: the orange button hides Look and Type while their ports stay. The question now opens as a strip under the lip. The labels stay readable, both buttons are 48px high, and the strip covers the terminal instead of resizing it. Wider than 760 px nothing changes.

In `index.html`, first inside `#asked`:

```html
<b>This stops the shell on your Mac.</b>
```

In `ask()` in `main.ts`, keep the state word on narrow pages:

```ts
const narrow = matchMedia("(max-width: 760px)").matches;
mood.textContent = on && !narrow ? "This stops the shell" : word;
```

In `style.css`, outside the media query:

```css
.asked b {
  display: none;
}
```

Inside `@media (max-width: 760px)`, delete the rules for `[data-asking] .jack`, `[data-asking] .port`, `.end .big`, `.end .big::after` and `.asked`, and add:

```css
.asked {
  position: absolute;
  z-index: 3;
  inset: 44px 0 auto;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
  padding: 12px 16px 16px;
  background: var(--cap);
  color: var(--cap-ink);
  box-shadow: 0 14px 20px -10px #0009;
}

.asked[hidden] {
  display: none;
}

.asked b {
  display: block;
  grid-column: 1 / -1;
  font-size: 18px;
  font-weight: 800;
}

.end .asked button {
  min-height: 48px;
  border-radius: 12px;
  font-size: 17px;
}

#stay {
  box-shadow: inset 0 0 0 2px currentColor;
}

.asked :focus-visible {
  outline-color: var(--cap-ink);
}
```

Focus still goes to Disconnect. Esc and Stay still go back to the terminal.

## Checked

- The whole exchange in Chromium, Firefox and WebKit: view, type, wrong digits, any other answer, the minute running out, a second device, revoke, and disconnect from the phone. With motion on and reduced.
- Contrast is at least 4.5:1, or 3:1 for large text, in every new state, both themes, at 1280, 768, 390 and 360 px wide and on a phone held sideways. Nothing is cut off or scrolls sideways.
- The disconnect strip: focus, Esc, Stay, button height, and that the terminal keeps its size. The CSS above was also tried on the real page's markup, in Chromium only.

## Not tested

A real phone, scanning the sample QR code, reading the digits at arm's length, a screen reader, and the real pairing code. The two new messages do not exist yet.
