# @deckbake/recipe-asciinema

Record terminal sessions into [asciicast](https://docs.asciinema.org/manual/asciicast/v2/)
files and embed them in [Slidev](https://sli.dev) decks via the
`<AsciinemaCast>` component.

This package is **both** a deckbake recipe plugin and a Slidev addon. One
install gives you the recording backend (driven by
[`@deckbake/cast-recorder`](../cast-recorder/)) _and_ the player component
that renders the cast in-deck.

## Install

```sh
pnpm add @deckbake/recipe-asciinema
```

## Wire it up

In your deck's `slides.md` headmatter — so Slidev picks up the
`<AsciinemaCast>` component:

```yaml
---
addons:
  - '@deckbake/recipe-asciinema'
---
```

In `deckbake.config.ts` — so the deckbake runner sees the backend:

```ts
import { defineConfig } from 'deckbake'
import asciinema from '@deckbake/recipe-asciinema'

export default defineConfig({
  plugins: [asciinema({ tapesDir: 'tapes' })],
})
```

(`via:` defaults to `local:host`. Point it at a compose service to record
inside a container: `asciinema({ via: 'compose:recorder' })`.)

## Per-slide recipe

```yaml
---
recipe:
  asciinema:
    file: hello.sh         # path under tapesDir/ (alias: tape)
    artifact: hello.cast   # optional; default = slugified slide title
---

# A terminal demo

<AsciinemaCast src="/deckbake/hello.cast" />
```

Inline tapes work too — the recipe synthesises a tape file under
`.deckbake/synth-tapes/` for the duration of the run:

```yaml
recipe:
  asciinema:
    inline: |
      echo hello
      #$ expect hello
```

## Tape DSL

See [`@deckbake/cast-recorder`](../cast-recorder/) for the full directive
reference. Short version: lines starting with `#$ ` are control directives
(`wait`, `expect`, `sendcontrol`, `marker`, etc.); everything else is typed
char-by-char into the PTY.

## Player component (`<AsciinemaCast>`)

The player is slide-aware: it autoplays when its slide becomes active and
pauses (+ rewinds, by default) on leave, so re-entering the slide replays
from the start.

```html
<!-- default: GIF mode -->
<AsciinemaCast src="/deckbake/hello.cast" />

<!-- chapter mode: pause at each `#$ marker` in the tape, resume on click -->
<AsciinemaCast src="/deckbake/hello.cast" chapters />

<!-- chapters + a clickable chapter-pill nav strip -->
<AsciinemaCast src="/deckbake/hello.cast" chapters pills />

<!-- playthrough: the media plays straight through and the deck follows -->
<AsciinemaCast src="/deckbake/hello.cast" playthrough />
```

When `chapters` is enabled, declare `clicks: N` in the slide frontmatter
to match the number of markers in the tape. The recipe logs the recorded
marker count during `deckbake build` so you can cross-check.

Props:

| Prop            | Default     | Notes |
|-----------------|-------------|-------|
| `src`           | required    | URL to the `.cast` file |
| `chapters`      | `false`     | If true, pause at each asciicast `m` marker; resume on click. |
| `pills`         | `false`     | With `chapters`, render a clickable chapter-pill nav strip. |
| `playthrough`   | `false`     | Media plays straight through; the deck advances in step with it. |
| `autoreset`     | `'slide'`   | `'slide'` rewinds to 0 on leave; `'click'` / `'none'` preserve position. |
| `loop`          | `false`     | Forwarded to asciinema-player. |
| `speed`         | `1`         | Playback rate multiplier. |
| `idleTimeLimit` | `1.5`       | Collapse idle stretches longer than N seconds at playback. |
| `fit`           | `'both'`    | Forwarded to asciinema-player. |
| `theme`         | `'dracula'` | Forwarded to asciinema-player. |
| `cols` / `rows` | from cast   | Override the cast's PTY size. |

## Behaviour notes

- The recipe owns the bash PS1 / pager protocol via a generated rcfile;
  consumer images don't need to bake `PS1='>>> '` or pager-neutralisation
  into their Dockerfile.
- A non-zero tape exit code propagates as a recipe failure — no silent ✓
  while the cast captured an error. Use `<cmd> || exit $?` mid-tape to
  bail at a specific step.
- After `EOT`, the recorder waits up to `gracefulExitMs` (default 3000ms)
  for the shell to drain before killing it. Tune for slow shutdown traps.

## Options

| Option              | Default       | Notes |
|---------------------|---------------|-------|
| `via`               | `local:host`  | service handle to record against |
| `tapesDir`          | `recipes`     | host-relative dir resolved for `file:` / `tape:` |
| `cols` / `rows`     | `100` / `30`  | PTY size |
| `shell`             | `bash`        | shell to spawn |
| `expectTimeoutMs`   | `600000`      | per-`#$ expect` timeout |
| `gracefulExitMs`    | `3000`        | post-EOT exit wait before kill |
