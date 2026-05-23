# deckbake — implementation phases

A short plan for getting deckbake from "skeleton + design notes" to
"mpleo-demos migrated." Each phase ends with a verifiable artifact; don't
start the next until the current one demonstrably works.

This file rots fast. Update it as decisions land or skip steps. If a phase
grows past ~2 weeks of work, suspect over-scope and split.

## Phase 0 — Toolchain bootstrap

**Status**: shipped (`cdee61f`).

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

**Decisions that bind forward**:
- TS project references with `tsc -b`: `--noEmit` cascades to referenced
  composite projects (TS6310), which is incompatible. Emit goes to
  gitignored `dist/`. The `typecheck` script is `tsc -b` (not
  `tsc -b --noEmit`).
- pnpm 11 moved settings out of `package.json` into `pnpm-workspace.yaml`
  (`allowBuilds:`, etc.). Don't add a `"pnpm": { ... }` block to
  `package.json` — it's silently ignored.

## Phase 1 — Walking skeleton (core + driver-local + recipe-asciinema)

**Status**: shipped (`1f04592`..`4bc51d4`).

**Goal**: a one-slide deck with
`recipe: { asciinema: { tape: hello.sh } }` records a `.cast` and embeds
it via `<AsciinemaCast>`.

**Done when**:
- `@deckbake/core` implements: deck parser via `@slidev/parser`
  (slides.md → `Deck`), plugin runtime + lifecycle dispatcher,
  `ServiceRegistry`, `PipelineContext`, `resolveArtifact`, dry-run
  validator, `ExecError` for non-zero-exit propagation
- `@deckbake/driver-local` registers a `local:host` service whose `exec`
  spawns on the host via `child_process.spawn` (no shell), throwing
  `ExecError` on non-zero unless `allowNonZero: true`
- `@deckbake/recipe-asciinema`: backend shells out to
  `asciinema-automation` (Phase 5 will replace this); ships
  `AsciinemaCast.vue` ported from the reference consumer
- `deckbake` CLI: `deckbake build` (dry-run by default) and
  `deckbake build --execute`; loads `deckbake.config.ts` via `jiti`
- `examples/walking-skeleton/` deck exists; `verify.sh` builds a Linux
  container, records `hello.cast`, and `slidev build` embeds it
- Unit tests for parser + dispatcher + driver-local + plugin validate
  (~30 cases via `pnpm test`)
- CLI integration tests spawning the built CLI against the
  walking-skeleton (parseArgs → jiti → parseDeck → runBuild)
- Docker e2e test (`pnpm test:e2e`) gated by `DECKBAKE_E2E=1` that
  drives `verify.sh` and asserts a valid asciicast + Slidev dist
- GitHub Actions CI workflow runs gates + e2e on ubuntu-latest

**Notes**:
- This is the contract-validation phase. If the worked example in
  `__pressure_test__/` stops matching reality, fix the contract and the
  example before moving on.
- The `via:` resolution gets exercised here for the first time — watch
  for awkward seams (e.g. who owns the service-name string).

**Decisions that bind forward**:
- **Service naming**: drivers expose handles as `<driver>:<name>` (e.g.
  `local:host`, future `compose:<service>`). The driver name comes from
  the package's role, not the underlying transport — `local:host` is
  NOT `local:shell` because `child_process.spawn` doesn't need a shell.
- **`ExecError` contract**: every driver's `exec` throws `ExecError`
  on non-zero exit by default. Callers opt out with `allowNonZero: true`
  (rare — probing for tool availability). Phase 2's `driver-compose`
  must do the same so the runtime's catch-and-fail-recipe pattern works
  uniformly.
- **Tapes live under `<deck.dir>/<tapesDir>`**: `recipe-asciinema`'s
  `tapesDir` resolves relative to the slides.md location. Phase 4
  mpleo-demos can keep its `tapes/` at the project root by setting
  `tapesDir: '../tapes'`.
- **Recipe YAML shape**: `artifact:` lives **inside** the kind block;
  the parser lifts it onto `Recipe.artifact`. Other unknown keys stay
  in `Recipe.options`. New recipes in Phase 3 follow this shape.
- **asciinema on Windows is impossible** (USECASES.md was optimistic):
  asciinema 3.x (Rust) explicitly doesn't support Windows, and
  asciinema-automation depends on pexpect (Unix-only). The realistic
  story is Docker or WSL; rules.md documents this. The Phase 1
  `verify.sh` builds a Debian container with apt asciinema v2 +
  pinned `asciinema-automation==0.2.2`, mirroring the mpleo recorder.
- **Two-tier test pattern**: unit + CLI-integration tests in
  `pnpm test` (always run, pre-commit-enforced); Docker e2e in
  `pnpm test:e2e` (gated by `DECKBAKE_E2E=1`, CI-only-by-default).
  Phase 2's compose driver e2e should follow the same gate.
- **The Slidev addon CSS-import-from-`<script>` concern from
  USECASES.md didn't materialize**: Vite's bundler picks it up and
  produces working output. Don't move it preemptively.

## Phase 2 — Compose driver

**Status**: shipped.

**Goal**: the walking-skeleton deck builds under `driver-compose`
against a stay-alive container, end-to-end.

**Done when**:
- `@deckbake/driver-compose`: implements `buildStart` (compose up +
  healthcheck wait via `up -d --wait`), service registration with
  `docker compose exec` handlers (each throwing `ExecError` on
  non-zero), `buildEnd` (compose down -v)
- Service handles are registered as `compose:<service-name>` per the
  Phase 1 naming convention
- A `--keep-up` CLI flag skips teardown for debugging
- The walking-skeleton ships a second config
  (`deckbake.compose.config.ts`) alongside the existing local-driver
  one; both produce the same cast. Compose file builds on top of the
  Phase 1 Dockerfile, overriding its one-shot `CMD` with
  `command: ["sleep", "infinity"]` so `docker compose exec` can
  dispatch each recipe.
- A new e2e test (`compose-e2e.test.ts`) exercises the compose driver,
  gated by the same `DECKBAKE_E2E=1` flag as Phase 1's e2e; runs Node
  on the host (no bash wrapper, no cygpath) and containerises only the
  recorder service.

**Notes**:
- Project naming convention (`deckbake-<deckname>`) lives in this
  package, not core.
- Bind-mount semantics differ Windows vs Linux (USECASES.md "Pitfalls
  noted during research"). The compose-driver path sidesteps the cygpath
  dance entirely because Node spawns `docker.exe` directly.

**Decisions that bind forward**:
- **Host Node + container service** is the preferred driver shape.
  Phase 1's verify.sh path (whole Node process inside Docker) was a
  workaround for asciinema-on-Windows; Phase 2 eliminates the bash
  wrapper. Future drivers (Phase 3 playwright, Phase 4 mssql) should
  follow the same shape unless they fundamentally can't run from Node.
- **`PipelineContext.runOptions`** is part of the contract for
  cross-cutting CLI flags (`execute`, `keepUp`). Phase 3+ plugins can
  read it; do not abuse it for plugin-to-plugin state (still
  `ctx.state` for that).
- **Compose factory takes an explicit `services` list**.
  Auto-discovery via `docker compose config --services` was rejected —
  explicit beats implicit and matches the `via:` contract.
- **Dry-run is Docker-free**: `compose()`'s `buildStart`/`buildEnd`
  short-circuit when `ctx.runOptions.execute === false`. Authors can
  iterate on a deck's `validate()` path without Docker Desktop
  running. Phase 3 drivers should mirror this if their `buildStart` is
  expensive.
- **`docker compose up -d --wait`** is sufficient for services with
  healthchecks. The marker-file polling from mpleo-demos
  (`waitForRecorderReady`) is consumer-specific; deferred until
  Phase 4 actually needs it.
- **`--keep-up`** is a context-level flag (`runOptions.keepUp`), not
  driver-compose-specific. Other Phase 3+ drivers can honour the same
  flag by reading it from ctx.
- **`services.ts:set()` silently overwrites duplicates** — verified
  footgun but not addressed in Phase 2 (no second driver of the same
  kind exists yet). If Phase 3+ needs duplicate-key protection, add a
  one-line throw in `services.ts`.
- **Host↔container path translation lives in the driver, not in
  recipes.** `compose()` accepts a `mounts: [{ host, container }]`
  table; the driver rewrites any absolute host path under a declared
  mount to its container equivalent before each `docker compose exec`.
  Recipes stay driver-agnostic — they keep emitting host-side absolute
  paths (e.g. recipe-asciinema's tape path) and don't need to know
  the container layout. Cast/output paths are emitted relative and
  resolve via the container's `working_dir`.
- **The runtime guarantees the artifact's parent dir exists** before
  calling `plugin.record()`. `runtime.ts` mkdir-p's
  `dirname(resolveArtifact(recipe))` on the host. Surfaced because
  asciinema-automation silently exits 0 (writes nothing) if the
  target dir is missing — Phase 3 recorders likely have the same
  footgun, so the guarantee belongs in core, not each recipe.
- **Pin compose project name in the example** instead of relying on
  `defaultProjectName(deck.dir)`. The default uses `basename(deck.dir)`
  which is `slides` for any Slidev deck — collisions are guaranteed
  the moment a workspace has two decks. Real consumers should always
  set `project:` explicitly; the default is a convenience for one-off
  cases.

## Phase 3 — Browser + SQL recipes

**Status**: shipped.

**Goal**: all three recipe kinds work; a deck mixing them produces all
three artifact types in one build.

**Done when**:
- `@deckbake/recipe-playwright-bdd`: dispatches an exec via `via:`
  against a consumer-provided playwright runner; supports `feature:`
  (file-based) and `gherkin:` (inline synth); passes plugin-owned
  `DECKBAKE_*` env (`TAG`, `OUT_DIR`, `FEATURES_DIR`, `STEPS_DIR`) plus
  the recipe's `env:` block verbatim; ships `BrowserCast.vue` with the
  chapter strip
- `@deckbake/recipe-sqlcmd`: backend exec's sqlcmd via the configured
  service through `bash -c '...' wrapper "$1"` so `$MSSQL_SA_PASSWORD`
  expands inside the container; supports `inline:` / `file:` /
  `expect:`; preserves the inline `-- expect: <substring>` convention
  from mpleo-demos; writes JSON in the shape `SqlResult.vue` reads
- `examples/multi-recipe/` exercises all three kinds against a full
  compose stack (mssql + nginx + recorder + playwright) and a single
  `deckbake build --execute` produces a `.cast` + `.json` + `.webm`
- `multi-recipe-e2e.test.ts` gated by `DECKBAKE_E2E=1` validates the
  above; CI workflow runs it on ubuntu-latest

**Decisions that bind forward**:
- **Plugins own their artifact defaults.** Core's `resolveArtifact` is
  kind-agnostic; plugins pass `{subdir, ext}` at call time. Adding a
  third-party recipe plugin no longer touches core. `DEFAULT_KIND_DEFAULTS`
  and the registry-keyed lookup are removed from
  [packages/core/src/resolve-artifact.ts](packages/core/src/resolve-artifact.ts).
- **`ctx.mkdirArtifactParent(path)` helper** preserves the Phase 2
  "runtime guarantees artifact parent dir exists" guarantee without
  core knowing about kinds. Plugins call it once after `resolveArtifact`
  before exec or write.
- **`env:` block on recipes is the generic frontmatter→runner seam.**
  No consumer concept (tenant routing, storage state, auth tokens) lives
  in any deckbake plugin; consumers pipe them through `env:` and the
  runner reads what it cares about. Phase 4 mpleo-demos uses
  `env: { TENANT: ... }`, not a plugin-side `tenant:` field. The
  Phase 3 spec text mentioning `tenant:` was rewritten in light of this.
- **`DECKBAKE_*` env prefix is plugin-owned (reserved).** Recipes
  cannot set keys with this prefix; validate-time rejects collisions.
  Enforced in `recipe-playwright-bdd` and inherited by any future
  recipe that publishes plugin-owned env.
- **`{ host, container }` path pairs for env-conveyed paths.**
  `recipe-playwright-bdd`'s `featuresDir` / `stepsDir` / `outDir`
  accept `PathPair = string | { host, container }`. Strings normalise
  to identical pairs (works for driver-local). The pair shape sidesteps
  a missing capability in `driver-compose` (`composeExec` rewrites arg
  paths but not env values — see
  [packages/driver-compose/src/index.ts:107–116](packages/driver-compose/src/index.ts)).
  Future recipes that publish container-side paths via env should
  follow the same pattern, or driver-compose can be extended to
  translate env values later.
- **Runner contract is documented in the plugin's source header**,
  not enforced by code: the runner answers to env vars and writes
  `<DECKBAKE_TAG>.webm` to `<DECKBAKE_OUT_DIR>`. The plugin doesn't
  ship a runner image — consumers bring their own (see
  `examples/multi-recipe/playwright/`).
- **`recipe-sqlcmd` JSON output shape is locked** by `SqlResult.vue`'s
  read: `{ query, columns, rows, ranAt, durationMs }`. Phase 4 must
  preserve this shape verbatim or migrate the Vue component in lockstep.
- **Inline gherkin support uses `<featuresDir>/.synth/<tag>.feature`.**
  The plugin writes the file before exec and cleans up after (success
  or failure). Consumers gitignore `**/.synth/`. Single-shot per
  build; deck-scoping (mpleo's `DECK_NAME` pattern) deferred.
- **Two test scopes for the playwright recipe plugin:** unit tests
  mock `ctx.exec` and simulate the runner; e2e tests
  (`multi-recipe-e2e.test.ts`) drive a real playwright container with
  bddgen + real `playwright test` + real video capture. Don't let
  e2e-only behaviours (browser launch, video sidecars) sneak into the
  unit suite — the e2e gate exists precisely so unit tests stay fast.

**Notes**:
- Cross-recipe state via `ctx.state` was not exercised — the
  multi-recipe example has no narrative dependency between recipes.
  Convention deferred until a real consumer needs it (likely Phase 4).
- The playwright runner image (`examples/multi-recipe/playwright/`) is
  example-specific. Following the "second-consumer triggers
  abstraction" rule from Phase 4 "Notes", it does not get extracted
  into a shared `@deckbake/runner-playwright` package yet.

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
