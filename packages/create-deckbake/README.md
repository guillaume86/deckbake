# create-deckbake

Scaffold a fresh Slidev project pre-wired with [deckbake](../../README.md).

Under the hood it runs `pnpm create slidev@latest <dir>` (or your detected
package manager's equivalent), then `deckbake init` inside the result —
the two-step setup most users would otherwise do by hand.

## Usage

```sh
pnpm create deckbake my-deck
npm create deckbake@latest my-deck
yarn create deckbake my-deck
bun create deckbake my-deck
```

Force a specific package manager when auto-detection picks the wrong one:

```sh
pnpm create deckbake my-deck --pm npm
```

That leaves you in `my-deck/` with a Slidev project, a `deckbake.config.ts`,
and a sample recipe slide. From there:

```sh
cd my-deck
pnpm deckbake build       # produce artefacts
pnpm slidev               # present
```

To add a recipe plugin (e.g. terminal recordings):

```sh
pnpm deckbake add @deckbake/recipe-asciinema
```
