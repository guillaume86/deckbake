# @deckbake/core

The deck parser, plugin runtime, and shared types for [deckbake](../../README.md).

Everything in deckbake — the CLI, drivers, recipe plugins — is built on top of
this package. It owns:

- **Deck parsing** — read `slides.md`, extract per-slide `recipe:` frontmatter
  and headmatter `addons:` via `parseDeck()`.
- **Plugin contract** — the `DeckbakePlugin` interface, plus the lifecycle
  ordering across drivers and recipes.
- **Pipeline runtime** — `runBuild()` wires plugins together, fires hooks
  (`configResolved` → `buildStart` → `recipeStart` / `record` / `recipeEnd` →
  `buildEnd`), and collects timing + failures.
- **Service registry** — typed-by-string capability handles that drivers
  publish (`exec`, `interactive-shell`, `compose-overrides`) and recipes
  consume via `ctx.services.require('<driver>:<service>')`.
- **Addon loading** — discover `deckbake-plugin` packages listed in the deck's
  Slidev `addons:` headmatter and load their default-exported factories.
- **Artifact resolution** — turn a recipe's `artifact:` (or the slugified
  slide title) into a real path under the deck's `public/` tree.

## Install

This package is consumed transitively through [`deckbake`](../deckbake/) or any
driver/recipe plugin — you generally do not depend on it directly.

```sh
pnpm add @deckbake/core
```

## Surface

```ts
import {
  parseDeck,
  runBuild,
  loadAddonPlugins,
  createLogger,
  type DeckbakePlugin,
  type PipelineContext,
} from '@deckbake/core'
```

See [`src/types.ts`](src/types.ts) for the full type surface and
[`src/runtime.ts`](src/runtime.ts) for the lifecycle implementation.

## Stability

Pre-1.0. The plugin contract is being shaken out against real recipe plugins;
expect breaking renames until two independent recipes survive a refactor
without churn.
