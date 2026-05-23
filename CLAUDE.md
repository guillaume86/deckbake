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
specifics into core**; the canonical first consumer is documented in
[USECASES.md](USECASES.md) precisely so you can spot when an abstraction
is bending to fit it.

## Architecture

### Packages (pnpm workspace)

| Package | Role |
|---|---|
| `deckbake` | metapackage — CLI + sensible defaults for the "happy path" |
| `@deckbake/core` | deck parser, plugin runtime, lifecycle, types |
| `@deckbake/driver-compose` | `docker compose` lifecycle, service registry |
| `@deckbake/driver-local` | run on host, no containers |
| `@deckbake/recipe-asciinema` | terminal recording + `<AsciinemaCast>` Vue component |
| `@deckbake/recipe-playwright-bdd` | browser recording + `<BrowserCast>` |
| `@deckbake/recipe-sqlcmd` | SQL snapshot + `<SqlResult>` |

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
- Default artefact convention: recipes write to
  `<deck-public>/{casts,videos,sql}/<artefact-name>` so the deck's
  `<AsciinemaCast src="/casts/foo.cast" />` resolves without further wiring.
  Overridable per-plugin.

## Open questions to resolve in code

- Exact shape of `ServiceRegistry` — is it typed-by-name (`get<'mssql'>()`)
  or a free string map? Start free-string; add typing once a real plugin
  needs it.
- Cross-recipe state via `ctx.state` — define a small convention (key
  naming, JSON-serialisable values) so plugins from different authors don't
  trample each other. Defer until two plugins need to share state.
- Whether `deckbake build` watches `slides.md` by default. Probably not —
  recordings are slow, watch-mode would be misleading.
- How driver options compose (e.g. `compose:recorder` — does the recipe
  plugin name the service, or does the driver?). Lean toward the recipe
  plugin naming what it needs and the driver resolving it.

## Implementation phases

See [PHASES.md](PHASES.md) for the planned phasing. Five phases from
"toolchain bootstrap" to "consumer migration"; each ends with a
verifiable artifact. Don't start a phase before the previous one
demonstrably works.

Resist over-designing the plugin contract before two recipe plugins exist
— Hyrum's Law will tell you which shapes are real.

## Working agreements

- Don't add error handling, fallbacks, or validation for scenarios that
  can't happen. Trust internal code; validate at boundaries (config file,
  frontmatter parser, CLI args).
- Don't add features beyond what the immediate task requires.
- Default to writing no comments in code. Only add when WHY is non-obvious.
- For UI-adjacent changes (the Vue player components), test in a real
  Slidev build before claiming success. Type checks and unit tests verify
  correctness; they don't verify the slide actually renders.
- Don't reference USECASES.md from README.md or in published docs — that
  file is internal context for the canonical first consumer, not user-facing
  documentation. Treat it as a forcing function and a glossary.

## Where to look for concrete requirements

[USECASES.md](USECASES.md) documents the first real consumer in detail —
their stack, their hard requirements, their non-goals, and pointers to the
existing implementation that deckbake replaces. Use it as a forcing function
when the contract feels too abstract, and as a checklist before declaring a
slice "done."
