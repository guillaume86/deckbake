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

## Per-slide recipe

```yaml
---
recipe:
  playwright-bdd:
    feature: cost-centers.feature   # path under recipes/
    tag: cost-centers               # optional; default = basename(feature)
    artifact: cost-centers.webm     # optional
    env:                            # optional; merged onto config env
      MPLEO_SCENARIO: edit
---

<BrowserCast src="/deckbake/cost-centers.webm" />
```

Or inline a feature:

```yaml
recipe:
  playwright-bdd:
    gherkin: |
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
