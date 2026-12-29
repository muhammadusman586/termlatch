# Three directions for Termlatch

For issue #6. These are designs to choose from, not app code.

```sh
node design/serve.mjs
```

Open `http://127.0.0.1:4910/`. Pictures in `shots` were taken from the working pages.

- `window`: one lit window
- `cord`: the long cord
- `cells`: nothing but cells
- `shared`: sample shell, states, phone frame and fonts

The shell, the QR code and the answers from the Mac are samples. On the waiting screen, press `t`, `v` or click an answer to play the Mac's part.

## Assumptions

- After the Mac allows typing, the page can switch itself to looking only and back. If the Mac allows looking only, typing needs a new answer from the Mac.
- The connection lost screen uses the 60 second limit planned for M2.
- The command is called `termlatch`.

## Sources

- Photo: [Illuminated window in dark apartment building](https://unsplash.com/photos/gray-concrete-building-hHy5V05nXxU) by Sergey Nikolaev, [Unsplash licence](https://unsplash.com/license). We darkened the window for one version and lightened the whole picture for another.
- Fonts: Mona Sans, Fira Code, M PLUS Rounded 1c, Cascadia Code and Iosevka Charon Mono, SIL Open Font License 1.1, cut down to the characters used.
- The cord is drawn by `cord/cord.js`.
