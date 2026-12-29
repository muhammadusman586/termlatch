# Termlatch design

For issue #6. The owner chose `cord`, the long cord. Start with [HANDOFF.md](HANDOFF.md). Pairing a phone is in [PAIRING.md](PAIRING.md) and still needs the owner's yes. This is a design, not app code.

```sh
node design/serve.mjs
```

Open `http://127.0.0.1:4910/` for every state, or `directions.html` for the three first directions. Pictures were taken from the working pages. Those in `shots` are the first round, as the owner saw them.

- `cord`: the long cord, chosen
- `pairing`: the Mac's terminal and the phone side by side
- `window`: one lit window, not chosen
- `cells`: nothing but cells, not chosen
- `shared`: sample shell, states, phone frame and fonts

The shell, the QR code and the answers from the Mac are samples. On the waiting screen, click an answer to play the Mac's part.

## Sources

- Photo: [Illuminated window in dark apartment building](https://unsplash.com/photos/gray-concrete-building-hHy5V05nXxU) by Sergey Nikolaev, [Unsplash licence](https://unsplash.com/license). We darkened the window for one version and lightened the whole picture for another.
- Fonts: Mona Sans, Fira Code, M PLUS Rounded 1c, Cascadia Code (renamed Termlatch Mono) and Iosevka Charon Mono, SIL Open Font License 1.1, cut down to the characters used.
- The cord is drawn by `cord/cord.js`.
