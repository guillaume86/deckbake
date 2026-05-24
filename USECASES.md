# deckbake — use cases (first consumer)

This file captures the requirements that drove deckbake's design, derived
from the first concrete consumer: the **mpleo-demos** deck at
`~/source/repos/mpleo-demos/` (also
`c:/Users/GUI.LECOMTE/source/repos/mpleo-demos`).

Read this when the abstract contract in [CLAUDE.md](CLAUDE.md) feels too
speculative — these are the patterns the design has to serve. Do **not**
reference this file from README.md or published documentation; it is
internal forcing-function context, not user-facing.

## The consumer

`mpleo-demos` is a standalone toolkit for recording reproducible end-to-end
demos of the `mpleo branch *` family of CLI commands. The deliverable is a
Slidev deck that walks through:
- two engineers branch off and customise an HR app on isolated branch DBs
- their changes auto-conflict on a shared resource (a `TableId`)
- a `mpleo branch rebase` command auto-resolves the conflict

Every slide worth watching is a generated artefact: a terminal recording of
the CLI, a browser walkthrough of the admin UI, or a SQL snapshot showing DB
state at that point in the narrative.

## Existing implementation (code archaeology)

deckbake replaces ~1500 LoC of orchestration that already exists in
mpleo-demos. Before changing the deckbake contract, **read the existing
implementation** to understand what the shape needs to support:

- [mpleo-demos/runner/](../mpleo-demos/runner/) — the orchestrator deckbake
  replaces; especially `record-deck.ts` (deck parser + dispatch),
  `exec/compose.ts` (compose lifecycle), `exec/recorder.ts` (asciinema
  inside a stay-alive container), `exec/playwright.ts` (browser recipe
  with tenant routing), `exec/sql.ts`
- [mpleo-demos/slides/components/](../mpleo-demos/slides/components/) —
  the Vue players that move into `@deckbake/recipe-*` packages
- [mpleo-demos/docker/](../mpleo-demos/docker/) — the docker setup
  `driver-compose` must support; especially `compose.yaml`, `recorder/`,
  `tenants/`
- [mpleo-demos/tapes/](../mpleo-demos/tapes/) — the bash-with-`#$ expect`
  tape DSL the asciinema plugin consumes
- [mpleo-demos/browser/](../mpleo-demos/browser/) — the Playwright/BDD
  step library; this becomes a sibling workspace package in the migrated repo
- [mpleo-demos/slides/slides.md](../mpleo-demos/slides/slides.md) — the
  reference deck with all four recipe kinds in use
- [mpleo-demos/CLAUDE.md](../mpleo-demos/CLAUDE.md) — the consumer's own
  agent doc, written before extraction; contains the rationale for several
  design choices (e.g. why everything is containerised)

## Surface area we need to support

The mpleo deck exercises three recipe kinds and one driver:

| Kind | Mpleo's use | deckbake plugin |
|---|---|---|
| **terminal cast** | replay a bash tape against a fresh git workspace + the `mpleo` CLI, recording asciinema | `@deckbake/recipe-asciinema` |
| **browser walkthrough** | a Playwright/BDD scenario driving the admin UI of a multi-tenant web app, recording WebM | `@deckbake/recipe-playwright-bdd` |
| **sql snapshot** | a query against the live SQL Server, persisted as JSON for the deck to render | `@deckbake/recipe-sqlcmd` |
| **driver** | every recipe runs inside containers (corporate EDR kills the host alternatives); the stack is `docker compose` (mssql + the app + a recorder image with the mpleo binary baked in + a Playwright container) | `@deckbake/driver-compose` |

## Hard requirements

### 1. Persistent service stack across recipes

The deck has ~10 recipes that all run against the same mssql + web stack.
Tearing down and bringing back up between recipes is unacceptable — minutes
each. `driver-compose` must:
- stand the stack up once in `buildStart`
- keep it alive across every recipe
- tear down in `buildEnd`
- expose a `--keep-up` debug flag that skips the teardown when debugging
  a failed recipe

### 2. Cross-recipe state

Recipes compose into a narrative; they are **not** idempotent in isolation:

- Recipe 1 (`branches-new` tape) creates the branch DB `Mpleo_feature_cost_centers`
- Recipe 3 (a SQL snapshot) reads from that DB
- Recipe 5 (a browser walkthrough) authors a SysTable in that DB
- Recipe 7 (another SQL snapshot) verifies the resulting TableId

The pipeline must run recipes in deck order and not reset state between
them. The compose driver keeps the services alive; recipe plugins may also
publish state into `ctx.state` for downstream recipes to read.

### 3. Multi-tenant browser routing

The mpleo web app uses `HostnameTenantResolutionStrategy` — the first DNS
label of the request `Host` selects the tenant. The deck has two browser
recipes against different tenants of the same `web` container:
- `feature-cost-centers.127.0.0.1.nip.io`
- `feature-contract-allowances.127.0.0.1.nip.io`

The `recipe-playwright-bdd` plugin must accept a `tenant:` field in the
recipe frontmatter and pass it through to the browser driver as the request
`Host`. Tenants resolve via docker network aliases on the `web` service
(inside compose) and via public nip.io DNS (from the host browser).

### 4. Project-specific BDD steps as a sibling workspace package

The mpleo browser recipes use a step library that knows mpleo-specific
selectors:

```gherkin
When in module "Liste des tables" I click "Créer"
When in module "Table" I fill:
  | Table | Cost centers |
```

Those step impls are not generic — they encode mpleo's UI structure. They
live in a sibling workspace package (working name `@mpleo/bdd-steps`)
consumed by the deck. The `recipe-playwright-bdd` plugin must accept a
`steps:` path to import at recording time.

This pattern matters for any non-trivial consumer: generic BDD step
libraries don't exist because selectors are always project-specific.

### 5. Inline + file-based recipe sources

Some recipes are simple enough to inline in frontmatter (a SQL query is two
lines). Others are too big (a Gherkin scenario is 20 lines) and live in
their own file. Plugins must accept either:

```yaml
recipe:
  sqlcmd:
    inline: |
      SELECT name FROM sys.databases WHERE name LIKE 'Mpleo%'
    artifact: branches-databases.json
```

```yaml
recipe:
  playwright-bdd:
    feature: cost-centers.feature
    tenant: feature-cost-centers
    artifact: cost-centers.webm
```

The asciinema plugin reads tapes from `recipes/` (override via the
`tapesDir` factory option). The playwright-bdd plugin reads features
from `recipes/*.feature` (no factory option — Phase 10 collapsed this
to convention; step impls live alongside in `recipes/steps/`). SQL
typically inlines — the queries are short.

### 6. Dry-run validation

The deck author iterates on `slides.md` faster than they re-record. A
`deckbake build --dry-run` (default behaviour without `--execute`, mirroring
the existing runner) must:
- parse every recipe
- validate that referenced files exist (tape, feature, etc.)
- report kind / scenario / artefact path for each
- exit non-zero on any validation issue
- **not** spin up docker or do any recording

This is load-bearing for the authoring loop and must not regress.

### 7. Per-chapter + per-kind timing summary

10 recipes × (compose up + 5min recording + compose down) → 30+ minutes per
build. When something regresses, the author needs to know **which** recipe
got slower. The existing runner emits a timing table at the end of every
build, even on failure (in a `finally` block). Preserve this behaviour
verbatim — it's how regressions get bisected.

### 8. Artefact placement convention

Slidev serves anything under `slides/public/` at `/`. By default, recipes
must write to `slides/public/{casts,videos,sql}/<artefact-name>` so the
deck's `<AsciinemaCast src="/casts/foo.cast" />` etc. resolve without
further configuration. Overridable per-plugin / per-recipe via the
`artifact:` field, but the default convention is the above.

## Soft requirements / nice-to-haves

- VTT chapter tracks for browser WebMs — the existing
  [BrowserCast.vue](../mpleo-demos/slides/components/BrowserCast.vue)
  reads `<track kind="chapters">` and renders a strip of click-to-seek
  buttons. Preserve this in the migrated Vue player.
- Theme picker for asciinema casts (the existing
  [AsciinemaCastPicker.vue](../mpleo-demos/slides/components/AsciinemaCastPicker.vue)
  is a dev-only iteration tool for choosing a player theme that matches
  the deck). Keep as an optional dev component.
- A bash-with-`#$ expect` tape DSL driven by asciinema-automation
  (pexpect-based). The mpleo deck's tapes use this and it survives long
  silent stretches (dacpac schema generation) where demo-magic-driven
  recorders truncate. The recipe-asciinema plugin should ship this exact
  toolchain.

## Non-goals (informed by what mpleo-demos does NOT need)

- **No parallel recipe execution.** Sequential is fine and matches the
  cross-recipe state requirement (#2).
- **No hot-reload of artefacts during `slidev dev`.** Slidev's own watcher
  picks up new files in `public/`; that's enough.
- **No UI / dashboard / progress bar.** Terminal output is sufficient.
- **No cloud distribution of artefacts.** Small JSON files commit to the
  deck repo; `.webm`/`.cast` files may be gitignored at the consumer's
  discretion. That's a consumer policy, not a deckbake feature.
- **No idle-skip post-processing of recordings.** asciinema-player's
  `idleTimeLimit` collapses idle stretches at playback time — render-time
  compression was tried in mpleo-demos and explicitly abandoned.

## What success looks like for this consumer

After migration, the `mpleo-demos` repo contains:

```
mpleo-demos/
├── slides/
│   └── slides.md                    # deck source (per-slide `recipe:` frontmatter)
├── docker/
│   ├── compose.yaml                 # project-specific: mssql + mpleo web + recorder
│   ├── tenants/                     # tenant JSONs for the multi-tenant web app
│   └── recorder/Dockerfile          # bakes the mpleo binary into the recorder image
├── tapes/                           # mpleo-specific bash flows
├── browser/features/                # mpleo-specific Gherkin scenarios
├── packages/bdd-steps/              # workspace pkg: mpleo UI step impls
├── deckbake.config.ts               # wires up the plugins + driver
└── package.json                     # deps: deckbake, @deckbake/recipe-*, @deckbake/driver-compose, @mpleo/bdd-steps
```

The 1500 LoC of `runner/` is gone. The deck builds with:

```sh
pnpm deckbake build && pnpm slidev build
```

Adding a new slide-with-recipe becomes a markdown edit + maybe a new tape
or feature file. The mental model is "the deck describes itself; deckbake
makes it real."

## Pitfalls noted during research

- **Slidev has a built-in `record` headmatter field** controlling its own
  live-presentation recording feature. deckbake uses `recipe:` (per-slide)
  precisely to avoid this clash. Don't rename it back to `record`.
- **The asciinema-player CSS import** in the existing `AsciinemaCast.vue`
  is `import 'asciinema-player/dist/bundle/asciinema-player.css'` in the
  `<script>` block. That works when the file is in the deck; verify it
  still works when the file ships inside an npm package's `node_modules`.
  If broken, move the import to the addon's `setup/main.ts`.
- **Bind mounts on Windows + Docker Desktop** behave differently from Linux.
  The existing recorder snapshots its source into `/workspace` inside the
  container via tar rather than running on the bind-mounted source, to
  avoid host filesystem permission issues. `driver-compose` should not
  assume host-side bind mounts are first-class.
