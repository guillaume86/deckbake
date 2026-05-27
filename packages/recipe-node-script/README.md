# @deckbake/recipe-node-script

Capture stdout from a Node script and render it in [Slidev](https://sli.dev)
as an ANSI-aware terminal block.

Use this when your slide wants to show structured output — a typed dump, a
formatted table, a `chalk`-coloured log — without the cost (or the
typing-animation) of a real terminal recording. Faster than
`recipe-asciinema`, no PTY, no asciicast.

## Install

```sh
pnpm add @deckbake/recipe-node-script
```

## Wire it up

`slides.md` headmatter:

```yaml
---
addons:
  - '@deckbake/recipe-node-script'
---
```

`deckbake.config.ts`:

```ts
import { defineConfig } from 'deckbake'
import nodeScript from '@deckbake/recipe-node-script'

export default defineConfig({
  plugins: [nodeScript()],
})
```

## Per-slide recipe

```yaml
---
recipe:
  node-script:
    file: hello.mjs         # path under scriptsDir/ (alias: script)
    artifact: hello.txt     # optional
---

<ScriptOutput src="/deckbake/hello.txt" />
```

Inline scripts are written to `.deckbake/synth-scripts/` for the run:

```yaml
recipe:
  node-script:
    inline: |
      import chalk from 'chalk'
      console.log(chalk.green('ok'))
```

## Backend

Runs `node <path>` via the configured service handle (default
`local:host`). The raw stdout — ANSI escapes intact — is written to the
artifact path. The `<ScriptOutput>` Vue component parses ANSI to styled
HTML at render time, so the colours your script emits with
`chalk`/`picocolors` show up faithfully in the deck.

## Options

| Option        | Default       | Notes |
|---------------|---------------|-------|
| `via`         | `local:host`  | service handle to dispatch `node` against |
| `scriptsDir`  | `recipes`     | host-relative dir resolved for `file:` / `script:` |
| `nodePath`    | `node`        | path to the `node` binary inside the service |
