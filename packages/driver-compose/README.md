# @deckbake/driver-compose

The `docker compose` driver for [deckbake](../../README.md). Brings the
deck's compose stack up at `buildStart`, exposes each declared service as
a deckbake service handle, and tears it down at `buildEnd`.

## When to use it

Your recipes need to talk to backing services — a database for
`recipe-sqlcmd`, a Playwright runtime for `recipe-playwright-bdd`, your
app for a browser walkthrough. Anything that can't be reduced to "a binary
on the host PATH" belongs behind compose.

## Config

```ts
import { defineConfig } from 'deckbake'
import compose from '@deckbake/driver-compose'
import sqlcmd from '@deckbake/recipe-sqlcmd'

export default defineConfig({
  plugins: [
    compose({
      file: 'compose.yaml',
      services: ['mssql'],
      mounts: [
        { host: '/abs/host/path', container: '/work' },
      ],
    }),
    sqlcmd({ via: 'compose:mssql' }),
  ],
})
```

`mounts:` is a translation table — the driver doesn't add or read mounts
in `compose.yaml`, it only rewrites absolute host paths in exec args to
their container equivalent. Keep it in sync with the compose file's
`volumes:` declarations.

## Capabilities

| Capability            | Notes |
|-----------------------|-------|
| `exec`                | runs `docker compose exec <service> ...` |
| `interactive-shell`   | PTY-backed shell into a service, for `recipe-asciinema` |
| `compose-overrides`   | globs `.deckbake/*.compose.yaml` and `-f`s every match at `up --build` time |

Service handles are registered as `compose:<service-name>` — match the
`via:` value in your recipe options against the entries in `services:`.

## CI behaviour

- `deckbake build --dry-run` short-circuits before `compose up` — no Docker
  required for the dry-run gate.
- `deckbake build --keep-up` skips `compose down` so you can inspect
  containers after a failure.
