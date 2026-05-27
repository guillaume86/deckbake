# @deckbake/recipe-playwright-bdd

Record a browser walkthrough by running a [Gherkin](https://cucumber.io/docs/gherkin/)
feature through [playwright-bdd](https://vitalets.github.io/playwright-bdd/),
then embed the resulting `.webm` in [Slidev](https://sli.dev) via the
`<BrowserCast>` component.

Why BDD instead of raw Playwright tests? The same `.feature` files that
already drive your acceptance suite can drive your demo, so the live
demonstration and the test suite can't drift apart.

## Install

```sh
pnpm add @deckbake/recipe-playwright-bdd
```

This recipe needs a Playwright runtime, which has heavy native deps. It
runs **inside a container** managed by [`@deckbake/driver-compose`](../driver-compose/);
there is no host-only path. The recipe ships its own Dockerfile +
entrypoint and stages them under `<deck>/.deckbake/playwright-runner/`
at `configResolved`.

## Wire it up

`slides.md` headmatter:

```yaml
---
addons:
  - '@deckbake/recipe-playwright-bdd'
---
```

`deckbake.config.ts`:

```ts
import { defineConfig } from 'deckbake'
import compose from '@deckbake/driver-compose'
import playwrightBdd from '@deckbake/recipe-playwright-bdd'

export default defineConfig({
  plugins: [
    compose({ file: 'compose.yaml', services: ['web'] }),
    playwrightBdd({
      env: { MPLEO_BASE_URL: 'http://web' },
    }),
  ],
})
```

The recipe writes `.deckbake/playwright-bdd.compose.yaml` (an override) at
`configResolved`. Driver-compose's `compose-overrides` capability globs
`.deckbake/*.compose.yaml` and `-f`s every match at `up --build` time —
so the `playwright` service appears in your stack without you editing
`compose.yaml` by hand.

## Step definitions

Step definitions live at `<deck>/recipes/steps/`. The recipe's container
copies that directory in and `npm install`s on Linux — your host's
`node_modules` never crosses the bind mount, so platform differences
(macOS arm64, Windows) don't leak into the recording.

The `recipes/steps/package.json` is the source of truth for runtime deps
(`playwright-bdd`, `@cucumber/cucumber`, `@playwright/test`, anything
extra like `mouse-helper`).

**Pin `@playwright/test` to a version compatible with `playwright-bdd`'s
own dev-time `@playwright/test`** (look at the version in their
`devDependencies`, not the laxer `peerDependencies`). The bundled image
ships system browsers for **playwright 1.60.0**, so pinning your
`@playwright/test` to `1.60.0` is the safest default. Mismatches with
older `@playwright/test` (e.g. `1.49.0`) silently *hang* during
`pw:test:task "load tests"` — playwright-bdd uses internal APIs that
moved between minor releases, and missing them deadlocks module
loading. Symptoms: `playwright test` parks at 0% CPU forever, no
chromium launches, no test-results dir. If you bump the bundled image
base, bump your steps/`@playwright/test` to match.

## Per-slide recipe

```yaml
---
recipe:
  playwright-bdd:
    file: cost-centers.feature      # path under recipes/ (alias: feature)
    tag: cost-centers               # optional; default = basename(file)
    artifact: cost-centers.webm     # optional
    env:                            # optional; merged onto config env
      MPLEO_SCENARIO: edit
---

<BrowserCast src="/deckbake/cost-centers.webm" />
```

Or inline a feature (alias: `gherkin`):

```yaml
recipe:
  playwright-bdd:
    inline: |
      Feature: Login
        Scenario: happy path
          Given I am on the login page
          ...
```

## Options

| Option   | Default                     | Notes |
|----------|-----------------------------|-------|
| `via`    | `compose:playwright`        | service handle; second segment names the service in the generated override |
| `outDir` | `.deckbake/playwright-out`  | host dir for `.webm` output and bind-mounted into the runner |
| `env`    | _(empty)_                   | env vars passed to every BDD recipe; per-slide `env:` merges on top |

## Player component (`<BrowserCast>`)

`<BrowserCast>` wraps Slidev's built-in `<SlidevVideo>`, so it inherits
slide-aware play/pause: the video starts when the slide becomes active,
pauses on leave, and rewinds (controlled by `autoreset`). Use Slidev's
native `v-click` directive to gate playback until the first click step.

```html
<!-- default: plays on slide enter, pauses + resets on leave -->
<BrowserCast src="/deckbake/landing-page.webm" />

<!-- click-gated: hold until $clicks[0] -->
<BrowserCast src="/deckbake/landing-page.webm" v-click />

<!-- chapter track loaded; the recipe writes the sidecar
     when the runner produces test-results/chapters.vtt -->
<BrowserCast
  src="/deckbake/landing-page.webm"
  chapters="/deckbake/landing-page.chapters.vtt"
/>
```

Props (all optional except `src`):

| Prop       | Default   | Notes |
|------------|-----------|-------|
| `src`      | required  | URL to the `.webm` artifact |
| `chapters` | _(none)_  | URL to the `.chapters.vtt` sidecar — loads as a WebVTT chapter track |
| `autoplay` | `true`    | `true`, `'once'`, or `false`; forwarded to `SlidevVideo` |
| `autoreset`| `'slide'` | `'slide'`, `'click'`, or omitted; forwarded to `SlidevVideo` |
| `controls` | `true`    | Show native player controls |

### Chapter cues + `clicks:` validation

If the runner writes `chapters.vtt`, the recipe parses cue count and
warns at build time when it drifts from the slide's `clicks:` frontmatter
(missing, or set but mismatched). Declaring `clicks: N` to match cue
count gives you click-driven chapter advance via the (forthcoming)
`<ChapterNav>` component.

Cue authoring is left to the consumer's playwright config: emit a
`chapters.vtt` next to the `video.webm` (Playwright's `test-results/`
output dir) and the recipe will surface it.
