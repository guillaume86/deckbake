# deckbake

The CLI metapackage for [deckbake](../../README.md). Installs the `deckbake`
binary and the sensible-default driver (`@deckbake/driver-local`), so a deck
with only addon-style plugins can build out-of-the-box.

## Install

```sh
pnpm add -D deckbake
```

For a fresh project, prefer the scaffolder:

```sh
pnpm create deckbake my-deck
```

## Commands

```sh
deckbake build              # parse slides.md + run every recipe
deckbake build --dry-run    # validate without spinning up Docker / writing artefacts
deckbake build --keep-up    # leave 'docker compose down' un-run (debugging)
deckbake build --fail-fast  # stop at the first failure (default: report all)
deckbake init               # adopt deckbake in an existing Slidev project
deckbake add <name>         # install a plugin + wire it into the deck
deckbake remove <name>      # reverse 'deckbake add'
```

`deckbake build` is the happy-path entry point: it reads `slides.md` and
`deckbake.config.ts` from the current directory, loads any
`@deckbake/recipe-*` packages listed in the deck's Slidev `addons:`
headmatter, runs every slide's recipe, and writes artefacts into
`<deck>/public/deckbake/` by default.

The CLI auto-loads `.env` from the working directory (existing env wins),
so secrets forwarded to recipe containers don't need a manual `source .env`.

## Config

`deckbake.config.ts` is optional. When absent, deckbake builds from addons
alone using the local driver:

```ts
import { defineConfig } from 'deckbake'
import asciinema from '@deckbake/recipe-asciinema'

export default defineConfig({
  plugins: [
    asciinema({ tapesDir: 'tapes' }),
  ],
})
```

See the [workspace README](../../README.md) for the broader plugin model.
