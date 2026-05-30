# deckbake

> Bake your demo artefacts directly into a Slidev deck.

`deckbake` is a build toolkit for [Slidev](https://sli.dev) decks whose slides
embed generated artefacts — terminal recordings, browser walkthroughs, SQL
snapshots, anything reproducible from a script. The deck source itself
declares, in per-slide frontmatter, what each slide wants to embed; a build
step produces those artefacts.

Demos go stale the moment your CLI or UI changes. deckbake turns the deck
into the recipe: each slide says what it wants, `deckbake build` reproduces
it, and the next presentation reflects today's reality.

## What it looks like

`slides.md`:

```markdown
---
theme: default
addons:
  - '@deckbake/recipe-asciinema'
---

# A terminal demo

<AsciinemaCast src="/deckbake/hello.cast" />

---
recipe:
  asciinema:
    file: hello.sh
---
```

`deckbake.config.ts`:

```ts
import { defineConfig } from 'deckbake'
import asciinema from '@deckbake/recipe-asciinema'
import local from '@deckbake/driver-local'

export default defineConfig({
  plugins: [
    local(),
    asciinema({ via: 'local:host', tapesDir: 'tapes' }),
  ],
})
```

Then:

```sh
pnpm deckbake build       # produces every artefact the deck references
pnpm slidev               # presents the deck with everything baked in
```

## Architecture

A pnpm workspace of small packages. The core knows about decks, recipes, and
plugins. Everything else — how a recording is captured, how a service is
started, what gets rendered — is a plugin.

| Package | Role |
|---|---|
| `deckbake` | metapackage — CLI + sensible defaults |
| `@deckbake/core` | deck parser, plugin runtime, lifecycle |
| `@deckbake/driver-compose` | `docker compose` lifecycle, service registry |
| `@deckbake/driver-local` | host-shell driver (no containers) |
| `@deckbake/recipe-asciinema` | terminal recording + `<AsciinemaCast>` Vue component |
| `@deckbake/recipe-playwright-bdd` | browser recording + `<BrowserCast>` |
| `@deckbake/recipe-sqlcmd` | SQL snapshot + `<SqlResult>` |

Each recipe plugin is **also** a Slidev addon. One package ships both the
recording backend and the Vue player component — installing it gives you the
ability to record _and_ to embed.

## Plugin model

One plugin type, all methods optional:

```ts
interface DeckbakePlugin {
  name: string
  kind?: string                                  // recipe plugins only
  validate?(recipe, ctx): string[]
  record?(ctx, recipe): Promise<Result>          // recipe plugins only

  configResolved?(ctx): void | Promise<void>
  buildStart?(ctx): void | Promise<void>
  recipeStart?(ctx, recipe): void | Promise<void>
  recipeEnd?(ctx, recipe, result): void | Promise<void>
  buildEnd?(ctx, summary): void | Promise<void>
}
```

Drivers implement only the lifecycle hooks and publish service handles into
a shared context. Recipe plugins consume services by name (`via:
'<driver>:<service>'`) and never depend on a specific driver. Swapping
`driver-compose` for `driver-local` doesn't touch the recipe plugins.

## Status

Pre-1.0. The plugin contract and core architecture are stable and exercised
end-to-end against a real consumer deck (compose stack, all recipe kinds,
load-bearing cross-recipe state). Every package is implemented and tested.
The contract may still break before 1.0 — see `CLAUDE.md` for the non-goals
and working agreements that bound the scope.
