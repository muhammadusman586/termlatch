# Termlatch

Open a terminal from your Mac in a browser on another device, connected directly between the two.

**[See the landing page](https://termlatch.vercel.app)**

This is a personal project and the name is a working name. It works in tests on one Mac. A real phone and two different networks are not tried yet: see [the plan](docs/PLAN.md).

## Start

Needs Node 24 and pnpm 10.

```sh
pnpm install
pnpm check
```

Browser tests for the page run in Chromium, Firefox and WebKit against a fake agent:

```sh
pnpm --filter @termlatch/web exec playwright install
pnpm --filter @termlatch/web test:browser
```

## Layout

- `packages/protocol`: messages shared by both sides, with strict validation
- `apps/agent`: the command that runs on the Mac (M0)
- `apps/web`: the terminal page (M0)
- `apps/site`: the [landing page](apps/site/README.md), apart from the terminal page
- `docs`: [architecture](docs/ARCHITECTURE.md), [plan](docs/PLAN.md), [security](docs/SECURITY.md), [how we work](docs/WORKFLOW.md)

## Install on your Mac

With Node 24 and pnpm 10 on PATH, run this from a trusted clone.

```sh
./scripts/install
```

This installs the committed HEAD into a private copy at
`~/.local/share/termlatch` and links `~/.local/bin/termlatch`. The clone can
move or disappear. If needed run `export PATH="$HOME/.local/bin:$PATH"` in
each new shell. No shell files, login items or global packages change.
Stop active sessions before reinstalling or removing. Repeat the command
from an updated clone to replace the copy. Keep personal files outside it.

- Run `termlatch` from a trusted directory to open the local page. Approve
  only your own request on the Mac. Press Ctrl+C there to stop.
- Run `termlatch phone` only after setting `TERMLATCH_HOSTED_ORIGIN` to
  the approved [trial address](docs/HOSTING.md). Hosting defaults to off.
- Use `termlatch help` or `termlatch --version` for usage or the installed commit.
- Run `~/.local/bin/termlatch uninstall` to remove the link and private copy,
  including dependencies. Shared pnpm caches are left alone.
