# deckbake — agent handoff

## What this is

`deckbake` is a build toolkit for [Slidev](https://sli.dev) decks whose slides
embed generated artefacts (terminal recordings, browser walkthroughs, SQL
snapshots). Each slide's frontmatter declares a `recipe:` block; a CLI
(`deckbake build`) reads the deck, dispatches each recipe to a plugin, and
emits artefacts that the deck embeds via Vue components.

Concretely: this turns "demos go stale" into "demos rebuild from the deck's
own description, in CI if you want, before each show."

## What this is NOT

- Not a slide framework — Slidev is.
- Not a recording library — that's asciinema, Playwright, sqlcmd, etc.
- Not opinionated about how artefacts are produced — that's plugins.
- Not opinionated about where services run — that's drivers.

The core stays small on purpose. Anything that smells project-specific (a
specific docker layout, a specific app, a specific BDD step library) is
either a plugin or lives in the consumer's repo. **Resist baking consumer
specifics into core**; the canonical first consumer is the `mpleo-demos`
deck (sibling repo at `../mpleo-demos`) — validate abstractions against it
so you can spot when one is bending to fit a single consumer.

## Architecture

### Packages (pnpm workspace)

| Package | Role |
|---|---|
| `deckbake` | metapackage — CLI + sensible defaults for the "happy path" |
| `create-deckbake` | `npm/pnpm create deckbake` scaffolder for a fresh deckbake-wired Slidev project |
| `@deckbake/core` | deck parser, plugin runtime, lifecycle, types |
| `@deckbake/driver-compose` | `docker compose` lifecycle, service registry |
| `@deckbake/driver-local` | run on host, no containers |
| `@deckbake/recipe-asciinema` | terminal recording + `<AsciinemaCast>` Vue component |
| `@deckbake/recipe-playwright-bdd` | browser recording + `<BrowserCast>` |
| `@deckbake/recipe-sqlcmd` | SQL snapshot + `<SqlResult>` |
| `@deckbake/recipe-node-script` | Node-script (or inline JS) stdout capture, rendered as an ANSI terminal block |
| `@deckbake/cast-recorder` | tape DSL parser + node-pty runner + asciicast writer; used by recipe-asciinema (not a plugin) |

All TypeScript, all ESM. pnpm workspace; `workspace:*` between packages
during development.

### Plugin contract

One plugin type, with optional methods:

```ts
interface DeckbakePlugin {
  name: string
  kind?: string                       // present on recipe plugins (the frontmatter key it claims)
  validate?(recipe, ctx): string[]    // dry-run validation
  record?(ctx, recipe): Promise<Result>

  configResolved?(ctx): void | Promise<void>
  buildStart?(ctx): void | Promise<void>
  recipeStart?(ctx, recipe): void | Promise<void>
  recipeEnd?(ctx, recipe, result): void | Promise<void>
  buildEnd?(ctx, summary): void | Promise<void>
}
```

Lifecycle hooks fire in plugin-registration order across **all** plugins on
every event. A driver implements only lifecycle hooks; a recipe plugin
implements `kind` + `record` and may also use lifecycle hooks.

`recipeStart` fires for every recipe slide. `recipeEnd` fires only when a
recipe produces a *result* to observe — i.e. validation returned issues (the
result is an `Error`) or `record()` ran (result is a `RecipeResult` or the
error it threw). It does **not** fire for dry-run slides or for a recipe
whose plugin has no `record()` method, because there is no result.

A **driver** is two things: the *lifecycle owner of shared infrastructure*
(it brings the environment up at `buildStart`, keeps it alive while every
recipe runs, tears it down at `buildEnd`) and a *service registry* (once up,
it publishes capability handles recipes consume via `via:`). It owns "what's
shared across recipes" because it owns the thing the recipes mutate — the
compose driver owns the docker stack, the local driver owns the host shell.
A driver is **not** a per-recipe sandbox; if a recipe wants an ephemeral
environment it runs `docker run --rm` inside its own `record()`.

### Capabilities

The driver↔recipe seam is a small, enforced capability contract. A recipe
names the *capabilities* it needs, never the driver it wants — so a future
`driver-devcontainer` that publishes the same capabilities drops in without
any recipe rejecting it. The vocabulary today is three strings:

- **`exec`** — run an argv with env in a service, get back stdout/stderr/
  exit-code. Universal: every driver provides it, most recipes consume it.
- **`interactive-shell`** — return an argv prefix that dispatches a shell
  command interactively with a pty attached. driver-compose returns
  `['docker','compose',…,'exec','-it',svc]`; driver-local returns `[]`
  (the recipe spawns the shell directly). Used by recipe-asciinema.
- **`compose-overrides`** — accept recipe-supplied compose service
  definitions and include them in the shared stack. recipe-playwright-bdd
  writes `.deckbake/playwright-bdd.compose.yaml` at `configResolved`;
  driver-compose globs `.deckbake/*.compose.yaml` at `buildStart`. Only
  driver-compose provides it today.

Declaration + enforcement: each plugin declares its capabilities in **two**
places that must agree (synced by hand today). (1) An in-code `capabilities`
field on the plugin object — `{ provides }` for drivers, `{ requires }` for
recipes. This is the **authoritative** copy: `validateCapabilities` runs at
the start of `runBuild` — before any lifecycle hook or `record()` — and fails
loudly if a required capability is unprovided. It also covers plugins defined
inline in `deckbake.config.ts`, which have no `package.json`. (2) The same
sets in `package.json` as `deckbake.provides` / `deckbake.requires.capabilities`,
read only by the `deckbake add` CLI to tell — *before a package is even
imported* — whether adding a recipe also requires adding a driver. Keep the two
copies in sync. The runtime `ServiceHandle` shape (a free-form bag with optional
`exec` etc.) does not change — capabilities are a metadata layer for validation,
not a new type system. Add new strings only when a real recipe needs a
non-universal capability.

| Recipe | `requires.capabilities` |
|---|---|
| `node-script` | `["exec"]` |
| `sqlcmd` | `["exec"]` |
| `asciinema` | `["exec", "interactive-shell"]` |
| `playwright-bdd` | `["compose-overrides"]` (transitively implies `exec`) |

### Shared context

Plugins do not import each other. They communicate through `ctx`:

```ts
interface PipelineContext {
  deckName: string
  outDir: string
  state: Map<string, unknown>     // free-form plugin state across recipes
  services: ServiceRegistry       // typed capabilities published by drivers
  exec(cmd, opts): Promise<...>
  logger: { step, warn, error }
}
```

Drivers publish to `ctx.services`; recipe plugins consume by name via
`via: '<driver>:<service>'` in their plugin options. This is the seam that
lets a recipe plugin work against multiple drivers without coupling.

**Cross-recipe state.** Recipes run serialised, in deck order, against the
shared driver-owned infrastructure. Pipeline state lives in the *services*,
not in deckbake: the mssql container holds DB rows, the recorder container
holds the git checkout, and later recipes see what earlier ones mutated.
`ctx.state` is a back-channel for plugin-internal coordination (e.g. one
recipe recording the tenant it authored so the next recipe's SQL knows which
DB to query) — not for artefact-pipeline state. Think of each recipe as a
Docker build step (`FROM <prior state> RUN record()`); that layered analogy
is the north star for *future* input-fingerprint caching, not a current
requirement — today every build re-runs every recipe.

### Slidev integration

Each recipe plugin is **also** a Slidev addon. The same package ships:
- The Vue player component (auto-registered when the consumer lists the
  package in their Slidev `addons:` headmatter)
- The Node-side recording backend (loaded by `@deckbake/core` when listed
  in `deckbake.config.ts`)

There is no monolithic `slidev-addon-deckbake`. Plugins are end-to-end
cohesive: install one package, get both the capture and the render.

A consumer deck lists each recipe plugin twice — once in `slides.md`
headmatter `addons:` (so Slidev sees its components) and once in
`deckbake.config.ts` `plugins:` (so the runner sees its backend). The
duplication is annoying but acceptable; do not try to eliminate it with
build-time magic unless a clean Slidev hook appears.

### Frontmatter convention

Per-slide recipe key: **`recipe:`**. Renamed from `record:` to avoid a clash
with Slidev's built-in `record` headmatter, which controls live-presentation
recording (a different feature entirely). The first nested key under
`recipe:` must match a registered plugin's `kind`:

```yaml
recipe:
  asciinema:        # routes to plugin where kind === 'asciinema'
    tape: hello.sh
```

A recipe block has exactly one kind key. Cross-cutting fields (`artifact`,
`tenant`, etc.) sit alongside the kind key and are validated by the plugin.

## Conventions

- pnpm workspace, `workspace:*` between packages during dev
- TypeScript everywhere; ESM-only (`"type": "module"`)
- Each recipe plugin's `package.json` declares `keywords: ["slidev",
  "slidev-addon"]` so it shows up in Slidev's ecosystem search
- No build step required for the Slidev side — Slidev compiles `.vue` and
  `.ts` files at deck-build time
- Core package ships a `bin: deckbake`
- LF line endings, normalised via `.gitattributes` when first introduced
- Default artefact convention: every recipe writes to a single
  `<deck-public>/deckbake/<artefact-name>` subdir so the deck's
  `<AsciinemaCast src="/deckbake/foo.cast" />` resolves without further
  wiring. (Each recipe still picks its own file extension via
  `ArtifactDefaults.ext`; the `subdir` is uniformly `deckbake`.) Overridable
  per-plugin.

## Non-goals & scope boundaries

Deliberately out of scope — don't build these without a real, surfaced need:

- **No parallel recipe execution.** Sequential matches the cross-recipe
  state model; recipes mutate shared services in deck order.
- **No incremental caching / DAG in v1.** Every build re-runs every recipe.
  The Docker-layer analogy says *how* to add fingerprint caching later; it's
  not a commitment to build it. No `depends_on:`, no `deckbake.lock`.
- **No watch mode.** Recordings are slow; reactive rebuild would mislead.
- **No hot-reload of artefacts during `slidev dev`** — Slidev's own watcher
  picks up new files in `public/`.
- **No UI / dashboard / progress bar.** Terminal output is sufficient.
- **No cloud distribution of artefacts.** Committing JSON vs. gitignoring
  `.webm`/`.cast` is consumer policy, not a deckbake feature.
- **No idle-skip post-processing.** asciinema-player's `idleTimeLimit`
  collapses idle stretches at playback time (render-time compression was
  tried and abandoned).
- **No reactive notebook semantics, no deck composition.**

Resist over-designing the plugin contract before a real recipe needs a new
shape — Hyrum's Law will tell you which shapes are real.

## Pitfalls

- **Windows + Docker Desktop bind mounts** behave differently from Linux.
  driver-compose must not assume host-side bind mounts are first-class; the
  recorder snapshots its source into the container (via tar) rather than
  running on a bind-mounted host path, to dodge filesystem-permission issues.
- **asciinema-player CSS import** ships inside the recipe package's
  `node_modules`. If the `import '…/asciinema-player.css'` in the `<script>`
  block breaks when loaded from a package (vs. from the deck), move it to the
  addon's `setup/main.ts`.

## Working agreements

- Don't add error handling, fallbacks, or validation for scenarios that
  can't happen. Trust internal code; validate at boundaries (config file,
  frontmatter parser, CLI args).
- Don't add features beyond what the immediate task requires.
- Default to writing no comments in code. Only add when WHY is non-obvious.
- For UI-adjacent changes (the Vue player components), test in a real
  Slidev build before claiming success. Type checks and unit tests verify
  correctness; they don't verify the slide actually renders.

## Where to look for concrete requirements

When the contract feels too abstract, validate it against the canonical
first consumer — the `mpleo-demos` deck in the sibling repo `../mpleo-demos`
(see its own `CLAUDE.md` for the consumer-side rationale). It exercises all
recipe kinds against a persistent compose stack with load-bearing
cross-recipe state, so it's the forcing function for "is this abstraction
real?" and a checklist before declaring a slice "done". Keep consumer
specifics there, not in core.
