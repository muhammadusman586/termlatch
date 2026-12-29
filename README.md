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
