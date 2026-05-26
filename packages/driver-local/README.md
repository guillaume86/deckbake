# @deckbake/driver-local

The host-shell driver for [deckbake](../../README.md). Publishes a
`local:host` service that runs recipe commands directly on the machine
invoking `deckbake build` — no containers, no compose stack.

## When to use it

- You're prototyping a recipe and don't want the Docker round-trip.
- Your recipe needs nothing more than `node`, `bash`, or another binary on
  the host PATH.
- You want the lowest-friction setup for `recipe-asciinema` or
  `recipe-node-script` against host tools.

For anything that needs a sidecar service (a database, a Playwright
runtime, anything in `compose.yaml`), reach for
[`@deckbake/driver-compose`](../driver-compose/) instead.

## Implicit registration

`deckbake` auto-wires `driver-local` when no driver in your config provides
the `exec` capability. You usually don't need to import it; just configure
your recipes and the local driver appears under the hood.

## Explicit use

```ts
import { defineConfig } from 'deckbake'
import local from '@deckbake/driver-local'
import nodeScript from '@deckbake/recipe-node-script'

export default defineConfig({
  plugins: [
    local(),
    nodeScript({ via: 'local:host' }),
  ],
})
```

## Capabilities

| Capability          | Provided as       |
|---------------------|-------------------|
| `exec`              | `local:host.exec` |
| `interactive-shell` | `local:host.interactiveShell` |

Env merging follows POSIX precedence: `opts.env` overlays `process.env`.
