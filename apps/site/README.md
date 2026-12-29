# Landing page

It never connects to a Mac. Every terminal on it is pretend.

```sh
pnpm --filter @termlatch/site build
pnpm --filter @termlatch/site preview
pnpm --filter @termlatch/site test:browser
```

The preview is at `http://127.0.0.1:4950/`, with the strict policy from `public/vercel.json`.

It is online at https://termlatch.vercel.app, on Vercel. Merging does not deploy: build, then deploy the `dist` folder.

## Keep these

- Every cord is worked out from `scrollY`. Do not store what has already played.
- `.cord` and `.grab` need `overflow-anchor: none`. Without it Chrome uses the moving canvas to remember the place, and a reload jumps to the top.
- `.shell` needs `overscroll-behavior: auto`, or the page gets stuck when the pointer is over the terminal.
- `scroll-behavior` stays `auto`. Only the orange button scrolls smoothly.
- `.code` stays hidden until the repository is public.
- “Two ends. No middle.” must change if a relay is added.
