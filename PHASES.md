# deckbake — implementation phases

A short plan for getting deckbake from "skeleton + design notes" to
"mpleo-demos migrated." Each phase ends with a verifiable artifact; don't
start the next until the current one demonstrably works.

This file rots fast. Update it as decisions land or skip steps. If a phase
grows past ~2 weeks of work, suspect over-scope and split.

## Phase 0 — Toolchain bootstrap

**Goal**: every quality gate from `.claude/rules.md` runs green on an
empty repo.

**Done when**:
- `pnpm install` succeeds against the workspace
- `pnpm typecheck` / `pnpm lint` / `pnpm test` all exit 0
- Pre-commit hook fires and runs the gates
- `biome.json`, `vitest.config.ts`, per-package `tsconfig.json` with
  project references all exist and are wired up
- A first `feat(repo): bootstrap toolchain` commit lands

**Notes**:
- The TS pressure-test in
  `packages/core/src/__pressure_test__/example.ts` must typecheck — treat
  it as the canary for the contract until real code arrives.
- Skip Changesets config until phase 1; nothing publishable yet.

## Phase 1 — Walking skeleton (core + driver-local + recipe-asciinema)

**Goal**: a one-slide deck with
`recipe: { asciinema: { tape: hello.sh } }` records a `.cast` and embeds
it via `<AsciinemaCast>`.

**Done when**:
- `@deckbake/core` implements: deck parser (slides.md → `Deck`),
  plugin runtime + lifecycle dispatcher, `ServiceRegistry`,
  `PipelineContext`, `resolveArtifact`, dry-run validator
- `@deckbake/driver-local` registers a `local:shell` service whose `exec`
  spawns on the host
- `@deckbake/recipe-asciinema`: backend shells out to `asciinema rec`;
  ships `AsciinemaCast.vue` (ported from the existing component in the
  reference consumer)
- `deckbake` CLI: `deckbake build` and `deckbake build --dry-run` work,
  with the dry-run path printing kind / scenario / artifact for every
  recipe
- `examples/walking-skeleton/` deck exists with one slide + one tape +
  one config; `pnpm deckbake build` produces the cast and
  `pnpm slidev build` embeds it
- Unit tests for the parser + dispatcher; one integration test that
  builds the walking-skeleton deck end-to-end

**Notes**:
- This is the contract-validation phase. If the worked example in
  `__pressure_test__/` stops matching reality, fix the contract and the
  example before moving on.
- The `via:` resolution gets exercised here for the first time — watch
  for awkward seams (e.g. who owns the service-name string).

## Phase 2 — Compose driver

**Goal**: the walking-skeleton deck builds under `driver-compose`
against a stay-alive container, end-to-end.

**Done when**:
- `@deckbake/driver-compose`: implements `buildStart` (compose up +
  healthcheck wait), service registration with `docker compose exec`
  handlers, `buildEnd` (compose down -v)
- A `--keep-up` CLI flag skips teardown for debugging
- The walking-skeleton's `deckbake.config.ts` swaps `local()` for
  `compose()` and still produces a cast
- Integration test spins up a minimal compose stack (just the recorder
  image) and tears it down

**Notes**:
- Project naming convention (`deckbake-<deckname>`) lives in this
  package, not core.
- Test on Windows + Docker Desktop early — bind-mount semantics differ
  from Linux (see USECASES.md "Pitfalls noted during research").

## Phase 3 — Browser + SQL recipes

**Goal**: all three recipe kinds work; a deck mixing them produces all
three artifact types in one build.

**Done when**:
- `@deckbake/recipe-playwright-bdd`: backend drives Playwright + a BDD
  runner; accepts a `steps:` path option; passes recipe-level `tenant:`
  to the runner via env; ships `BrowserCast.vue` with the chapter strip
- `@deckbake/recipe-sqlcmd`: backend exec's sqlcmd via the configured
  service; writes JSON in the shape `<SqlResult>` reads; ships
  `SqlResult.vue`
- A multi-recipe example deck exercises all three kinds and produces
  three artifacts in one build

**Notes**:
- This phase pressure-tests cross-recipe state (`ctx.state`). If the
  example needs asciinema → sqlcmd state sharing, plumb the convention
  now; otherwise defer it until a real consumer needs it.
- The BDD step library is just a `steps:` path — the playwright-bdd
  plugin imports it. Don't bake a generic step library into the plugin.

## Phase 4 — Mpleo-demos migration

**Goal**: the canonical consumer (see USECASES.md) uses deckbake; its
`runner/` directory is deleted.

**Done when**:
- The consumer's `runner/` directory is gone (~1500 LoC deleted)
- A sibling workspace package (e.g. `packages/bdd-steps/`) holds the
  project-specific Gherkin step impls
- The consumer's `slides/components/` is gone; components now come
  transitively from `@deckbake/recipe-*`
- All ~10 recipes in the consumer's `slides.md` build green
- Timing summary parity with the existing runner (per-chapter +
  per-kind + total)
- The consumer's Slidev bumps to the major deckbake targets
  (`^52.0.0`) as part of this work

**Notes**:
- This phase is the real integration test. Bugs surfaced here become
  deckbake bugs, not consumer bugs.
- Stop here for v0.1.0. Consider extracting any reusable BDD helpers
  into a `@deckbake/bdd-helpers` package only after a *second* consumer
  appears — premature abstraction is the bigger risk.

## Phase 5 — Port asciinema-automation to Node

**Goal**: `@deckbake/recipe-asciinema` drives the recording natively, so
the plugin doesn't need `pip install asciinema-automation` (or Python on
PATH) on the host running the build.

**Why this is now urgent** (surfaced during Phase 1 verification):
`asciinema-automation` (latest 0.2.4) was built against
`asciinema` **v2.x** (the Python CLI). It parses asciinema's v2 startup
banner (`recording asciicast to <file>`) and passes v2-only flags
(`--cols`/`--rows`). Upstream asciinema is now on **v3.x** (Rust
rewrite): different banner, no `--cols`/`--rows` (replaced by
`--window-size COLSxROWS`), default output format is asciicast-v3 (not
v2). v3 also dropped Windows support entirely. The result: the working
toolchain is now Debian-only (apt's asciinema v2 + `pip install
asciinema-automation==0.2.2`), and that line is unmaintained. We're
pinned to a legacy stack that ages out further every release.

**Done when**:
- A Node port of the `#$ expect <regex>` / `#$ wait <ms>` tape DSL lives
  inside `@deckbake/recipe-asciinema` (or a sibling package), using
  `node-pty` for the pseudo-terminal seam and a small regex-driven flow
  loop in TS
- The port targets asciinema v3 output (asciicast-v3 JSON-lines) — read
  https://docs.asciinema.org/manual/asciicast/v3/ for the schema. Or
  emit the format directly from `node-pty` capture without invoking
  `asciinema rec` at all (the format is simple enough).
- The plugin's `record()` no longer shells out to Python OR to the
  asciinema CLI; everything happens in-process.
- The walking-skeleton example builds end-to-end with no Python or
  asciinema-CLI dependency.
- All mpleo-demos tapes still produce playable casts (idle gaps
  preserved within tolerance).
- The Phase 1 verify.sh image no longer needs apt asciinema or pip.

**Notes**:
- The pexpect-based Python implementation is small (≈300 LoC). Port the
  flow logic, not the abstraction — keep the surface tight enough that a
  second tape DSL could swap in later without touching `record()`.
- Phase 1 ships shelling out to `asciinema-automation` against asciinema
  v2; the migration in Phase 4 keeps using that. This phase replaces the
  underlying tool without changing the per-slide `recipe:` contract.
- Consider whether `node-pty` belongs in `@deckbake/recipe-asciinema`
  directly (heavy native dep with prebuilds) or in a sibling
  `@deckbake/pty` so other recipe plugins can reuse it.
