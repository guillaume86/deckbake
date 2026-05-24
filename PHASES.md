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
  `asciinema-automation` (Phase 7 will replace this); ships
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
  `tapesDir` resolves relative to the slides.md location. Phase 6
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
  wrapper. Future drivers (Phase 3 playwright, Phase 3 sqlcmd) should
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
  Phase 6 actually needs it.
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
  runner reads what it cares about. Phase 6 mpleo-demos uses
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
  read: `{ query, columns, rows, ranAt, durationMs }`. Phase 6 must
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
  Convention deferred until a real consumer needs it (likely Phase 6).
- The playwright runner image (`examples/multi-recipe/playwright/`) is
  example-specific. Following the "second-consumer triggers
  abstraction" rule from Phase 6 "Notes", it does not get extracted
  into a shared `@deckbake/runner-playwright` package yet.

## Phase 4 — Capability model + path/output unification

**Status**: shipped (`2c7e90c`, `75d1cd8`, `a7c4fe1` on branch
`redesign/ux-first`, merged via `a32096e`).

**Goal**: every plugin declares what it provides/requires; core
validates at `configResolved` before any `record()` runs; outputs land
in `public/deckbake/` regardless of recipe kind; inputs come from
`recipes/` regardless of recipe kind.

This phase is the foundation for the UX rework documented in
[UX.md](UX.md), [BUILD-MODEL.md](BUILD-MODEL.md), and [AUDIT.md](AUDIT.md).
It supersedes the old Phase 4 ("Plugin/consumer boundary cleanup") —
the remaining boundary concerns specific to playwright-bdd move to
Phase 10.

**Done when**:
- Each first-party recipe and driver package has a `deckbake:` field
  in `package.json` containing `kind`, `factory`, `autoWire`, and (for
  recipes) `requires.capabilities` or (for drivers) `provides`.
  Capability matrix matches [AUDIT.md](AUDIT.md)'s summary.
- Core has a ~30-line capability validator called from
  `configResolved`. On a missing capability it throws with a clear
  message naming the recipe and the missing capability (e.g.
  `"recipe-asciinema needs 'interactive-shell'; no registered driver
  provides it"`).
- `parser.ts publicDir` default is `'public'` (was `'slides/public'`).
- `ARTIFACT_DEFAULTS.subdir` for `recipe-asciinema`, `recipe-sqlcmd`,
  `recipe-playwright-bdd` is `'deckbake'` (was `'casts'`, `'sql'`,
  `'videos'`).
- `recipe-asciinema` accepts an `inline:` option alongside `tape:`,
  with exactly-one-of validation, mirroring sqlcmd's
  `inline:`/`file:` shape.
- `recipe-asciinema.tapesDir` default is `'recipes'` (was `'tapes'`).
- `recipe-sqlcmd.queriesDir` default is `'recipes'` (was `'queries'`).
- `recipe-playwright-bdd` path defaults are NOT changed in this phase
  — they're entangled with the redesign in Phase 10.
- `driver-local` publishes `interactiveShellPrefix: []` on its
  service handle (was unset).
- `examples/walking-skeleton` builds end-to-end with the new defaults.
  Still uses an explicit `deckbake.config.ts` — addons-driven loading
  lands in Phase 5.
- Unit tests cover the capability validator: missing capability,
  unknown capability name, multi-driver providers.

**Decisions that bind forward**:
- **Capabilities live in package.json metadata, not in runtime types.**
  `ServiceHandle` stays a free-form bag; the validator works off the
  declarations. Lets us add capabilities without touching
  `@deckbake/core`'s TS types.
- **Two-string capability vocabulary**: `exec` (universal) and
  `interactive-shell`. New strings emerge only when a real recipe needs
  one. CLAUDE.md's "resist over-designing" applies here.
- **Recipes only `require`; drivers only `provide`.** No symmetric
  `requires.driver` field. A future driver that publishes the same
  capabilities should drop in transparently.
- **`recipe-playwright-bdd` capability declaration is provisional**
  (`["exec"]`). Phase 10 revisits if the redesign surfaces a missing
  capability name.

**Notes**:
- This phase is the foundation. Subsequent phases depend on the
  capability metadata being in place — addons-driven loading needs to
  validate after loading; the CLI's `add` needs to consult metadata to
  decide whether to autowire.
- Walking-skeleton's `deckbake.config.ts` stays in this phase for
  parity with the existing test surface. It only goes away in Phase 5.

## Phase 5 — Addons-driven loading + `@deckbake/recipe-node-script`

**Status**: shipped (`85f0b09`, `c5d42ea` on branch
`redesign/ux-first`, merged via `a32096e`).

**Goal**: a Slidev project with just `package.json` + `slides.md` (no
`deckbake.config.ts`) runs `deckbake build` successfully when all
recipes auto-wire. The default recipe (`node-script`) exists and works
against the implicit local driver.

**Done when**:
- Core's runtime reads `deck.headmatter.addons` and dynamically imports
  each entry's default export. For each, it reads the imported
  package's `deckbake:` metadata. If `autoWire: true`, it calls the
  factory with no options and registers the result. If the same
  package is already explicitly registered in `config.plugins:`, the
  addons-driven load is skipped (explicit wins).
- The CLI no longer treats missing `deckbake.config.ts` as fatal.
  When absent, core synthesises an empty config and proceeds through
  the addons-driven loading path.
- A package in `addons:` but absent from `package.json deps` is a hard
  error (module resolution fails); the failure is annotated with the
  offending addon name and a hint to `pnpm install`.
- The implicit local driver is registered automatically when no driver
  appears anywhere (config or addons-driven). The moment any driver is
  registered explicitly or auto-wired, the implicit local is dropped.
- New package `@deckbake/recipe-node-script` ships:
  - Plugin: `kind: 'node-script'`,
    `requires.capabilities: ["exec"]`, `autoWire: true`.
  - Options: `{ via?, scriptsDir?, script | inline }` with
    exactly-one-of validation.
  - `record()` captures stdout (ANSI preserved) into
    `public/deckbake/<slugified-title>.txt`.
  - Vue component `<ScriptOutput>` uses `anser` (or equivalent) to
    render ANSI as a styled monospace block.
  - Unit tests cover plain output, ANSI-decorated output, inline
    content, exactly-one-of validation.
- `examples/walking-skeleton` removes its `deckbake.config.ts`. The
  deck builds via addons-only. Existing tests pass against the new
  shape.

**Decisions that bind forward**:
- **`addons:` is the single activation list.** Slidev reads it for
  component registration; deckbake reads it for plugin loading. Single
  declaration site per recipe.
- **A dep in package.json that's not in `addons:` is silently
  ignored.** Consumers can install a recipe to evaluate it, then
  activate by editing `addons:`. (See UX.md "Plugin discovery +
  metadata".)
- **node-script is the default recipe.** Subsequent CLI surface
  (`init`) defaults to wiring it. New consumers see a working slide on
  first build with zero config beyond the addon line.
- **`<ScriptOutput>` component lives in
  `@deckbake/recipe-node-script/components/`**, auto-registered as a
  Slidev addon. Same shape as `<AsciinemaCast>` / `<SqlResult>` /
  `<BrowserCast>`.

**Notes**:
- Phase 5 is the moment the "shadcn-like minimal project" UX becomes
  real. Watch the walking-skeleton's diff closely — this is the first
  time a consumer can have a working deckbake project with one less
  file than today.
- The recipe takes `anser` (or chosen equivalent) as a direct dep.
  Swap is package-local if a better ANSI library appears later.

## Phase 6 — CLI: `deckbake init` / `add` / `remove`

**Status**: shipped (`668d848` on branch `redesign/ux-first`,
merged via `a32096e`).

**Goal**: a consumer can adopt deckbake into an existing Slidev
project with `pnpm dlx deckbake init`, and extend it with new
recipes/drivers via `deckbake add` / `deckbake remove`. Hand-editing
`slides.md` headmatter or `package.json` becomes optional, not
required.

**Done when**:
- `deckbake add <name>`:
  - Resolves short name (`asciinema` → `@deckbake/recipe-asciinema`,
    falls back to `@deckbake/driver-asciinema`, then errors).
  - Detects the package manager via `npm_config_user_agent` (falls
    back to lockfile detection).
  - Installs the package via the detected PM.
  - Reads the package's `deckbake:` metadata.
  - If recipe (`kind != null`): appends the package name to
    `slides.md` headmatter `addons:` (YAML-aware edit; preserves
    surrounding formatting).
  - If driver: skips the slides.md edit.
  - Validates `requires.capabilities` against currently-registered
    drivers (counting both explicit and auto-wired). If a required
    capability is unmet, recursively runs `deckbake add` for a
    first-party driver that provides it. If no first-party driver
    matches, errors with a clear message.
  - If `autoWire: false`: creates `deckbake.config.ts` from a minimal
    template if absent, then appends the package's `configHint` (from
    `deckbake:` metadata) as a commented-out plugin entry inside
    `plugins:`.
  - Unless `--no-example`, appends an example slide demoing the
    recipe. The example is sourced from the installed package (e.g.
    `<pkg>/example.md` or a slide-generator function exported from
    the plugin).
- `deckbake remove <name>` reverses all of the above:
  - Uninstalls via the detected PM.
  - Removes the addon entry from `slides.md`.
  - Removes the commented-out block from `deckbake.config.ts` if
    present (string-match against the recorded `configHint`).
  - Removes the example slide if still recognisable; warns otherwise.
- `deckbake init`:
  - Refuses to run in a non-Slidev folder (missing `slides.md` or
    `@slidev/cli` not in deps). Error message points the consumer to
    `pnpm create deckbake`.
  - Internally calls `deckbake add node-script` for the recipe
    wiring.
  - Adds a `scripts.build:deck` entry to `package.json`.
  - Rewrites `scripts.build` to `deckbake build && slidev build` iff
    the existing value is exactly `slidev build` (else prints a note).
  - Appends `public/deckbake/` to `.gitignore`.
- Integration tests cover `init` in a fresh Slidev project, `add` for
  each first-party recipe/driver, `remove` for each. Tests spawn the
  built CLI against a fixture project and assert on the resulting file
  tree.
- The walking-skeleton example can be reproduced by:
  `pnpm create slidev test-deck && cd test-deck && pnpm dlx deckbake init`.

**Decisions that bind forward**:
- **No AST edits to `deckbake.config.ts`.** The CLI only appends
  commented-out blocks at a well-known marker. The user uncomments /
  customises. `remove` matches the same marker to reverse.
  Conservative, reliable, survives any consumer comments / unusual
  formatting in the file.
- **`slides.md` headmatter edits are YAML-aware** (using a YAML
  parser, not regex). Only the headmatter `addons:` field is
  modified; the body and other headmatter keys are preserved verbatim.
- **Example slides ship from the recipe package itself.** The CLI
  reads `example.md` (or a similar exported template) from the
  installed package. Recipes that don't ship an example skip the
  slide-append step.
- **First-party short-name resolution order**:
  `@deckbake/recipe-<name>` → `@deckbake/driver-<name>` → error.
  Documented in `deckbake add --help`. Third-party plugins must use
  the full package name.

**Notes**:
- This phase is the "shadcn moment" — adding a recipe becomes one
  command. Watch for paper-cuts in the `add` flow (PM detection on
  Windows, slides.md without trailing newline, etc.) — those are the
  details that determine whether v0.1.0 feels polished.
- `init` is intentionally just `add node-script` plus a couple of
  scaffolding steps. Keep that internal call-shape so behaviour stays
  consistent.

## Phase 7 — Port asciinema-automation to Node

**Status**: shipped (branch `phase-7-asciinema-node-port`).

**Goal**: `@deckbake/recipe-asciinema` drives the recording natively, so
the plugin doesn't need `pip install asciinema-automation` (or Python on
PATH) on the host running the build.

**Why this was urgent** (surfaced during Phase 1 verification):
`asciinema-automation` (latest 0.2.4) was built against `asciinema`
**v2.x** (the Python CLI). It parses asciinema's v2 startup banner
(`recording asciicast to <file>`) and passes v2-only flags
(`--cols`/`--rows`). Upstream asciinema is now on **v3.x** (Rust
rewrite): different banner, no `--cols`/`--rows`, default output format
is asciicast-v3, no Windows. The working toolchain was pinned to
Debian + apt's asciinema v2 + the unmaintained `asciinema-automation==0.2.2`.

**Done when** (all checked off):
- A new sibling package `@deckbake/cast-recorder` ports the tape DSL
  (`#$ wait`, `#$ delay`, `#$ expect`, `#$ send`, `#$ sendcontrol`,
  `#$ sendcharacter`, `#$ sendarrow`, `#$ sendlinearrow`, plus implicit
  sendLine for plain lines) to TypeScript + `node-pty`, with a small
  regex-driven flow loop and a per-char send-then-expect-echo pattern
  that mirrors pexpect's behaviour. ✓
- The package emits asciicast v2 (header + JSON-line events) directly
  from `node-pty` capture, with no shell-out to `asciinema rec`. v3 is a
  local format swap in `asciicast.ts` whenever the player ecosystem moves. ✓
- `@deckbake/recipe-asciinema` `record()` now calls `runTape()` and no
  longer invokes Python or the asciinema CLI; everything happens
  in-process. ✓
- The driver contract gained an optional
  `ServiceHandle.interactiveShellPrefix: readonly string[]` — empty for
  `driver-local`, `['docker', ...baseArgs, 'exec', '-it', svc]` for
  `driver-compose`. The recipe prepends it to `bash`. ✓
- `examples/walking-skeleton/verify.sh` builds end-to-end with no
  asciinema CLI and no pip in the image. ✓ (still needs
  `build-essential` + `python3` at *build* time for node-pty's
  node-gyp compilation — see "Decisions" below.)

**Decisions that bind forward**:
- **Asciicast v2 over v3**: chosen for asciinema-player compatibility and
  schema simplicity. v3 swap is contained to `packages/cast-recorder/src/asciicast.ts`.
- **`node-pty` lives in `@deckbake/cast-recorder`, not in the recipe
  package nor in a `@deckbake/pty` sibling**: CLAUDE.md's "wait for
  second consumer before abstracting" rule. Cast-recorder bundles DSL +
  pty + asciicast as one cohesive port of asciinema-automation.
- **Driver contract extension is minimal**: a single optional field on
  `ServiceHandle` (`interactiveShellPrefix`). No `spawnPty()` capability
  was added because only the asciinema recipe needs a pty today, and
  the recipe spawns it itself via cast-recorder. If a future recipe
  needs the same, promote then.
- **node-pty's Linux build needs python3 + build-essential**: 1.x ships
  no Linux prebuild and falls back to node-gyp. Build-time only —
  doesn't leak into runtime. Phase 10 (playwright-bdd redesign) is the
  natural place to consider shipping prebuilt recorder images so
  consumers don't pay this build cost.
- **No echo-disable / no-echo-wait directive yet**: per-char "type then
  wait for echo" matches pexpect's default. Tapes that disable echo
  (`stty -echo`) must use `#$ sendcharacter` (raw, no echo wait), same
  as in the Python original.

**Notes**:
- Tape DSL is preserved verbatim — existing mpleo-demos and
  walking-skeleton tapes work without edits.
- The Dockerfile leaks (PS1='\n>>> ', PAGER neutralisation,
  asciinema-automation pin) called out in the *old* Phase 4 are gone
  for recipe-asciinema. What remains of "plugin-owned container
  surface" concerns is playwright-specific and lives in Phase 10.

## Phase 8 — `create-deckbake` + examples restructure

**Status**: shipped (`389dd29`, `ea15e75` on branch
`redesign/ux-first`, merged via `a32096e`). Note: the
walking-skeleton restructure landed early as part of Phase 4
(`75d1cd8`) because it was entangled with the path-default changes;
Phase 8 contributed the new `create-deckbake` package and the
multi-recipe restructure.

**Goal**: `pnpm create deckbake <dir>` scaffolds a fresh
Slidev+deckbake project in one command; the in-repo `examples/*`
migrate to the project-root model from [UX.md](UX.md).

**Done when**:
- New package `create-deckbake`:
  - Bin: `create-deckbake` (so `pnpm create deckbake X` resolves via
    npm's `create-X` convention).
  - Wraps `pnpm create slidev@latest <dir>` (or detected PM
    equivalent).
  - `cd`s into the result; runs `deckbake init`.
  - Total surface: ~50 LoC of orchestration plus a small CLI for
    `--help` and `--<flag>` passthrough to `create-slidev`.
- `examples/walking-skeleton/` restructured:
  - Slidev project lives at the example root (no `slides/`
    subfolder).
  - No `deckbake.config.ts` (auto-wired via `addons:`).
  - Inputs in `recipes/`; outputs in `public/deckbake/`.
  - `verify.sh` updated for the new layout.
- `examples/multi-recipe/` restructured similarly. The container /
  runner image work that lives there stays as project-specific
  fixtures.
- Top-level `slides/` directory at the repo root is deleted (it was
  just an artefact dump from earlier phases).
- The integration tests for `init` / `add` / `remove` (Phase 6) run
  against the restructured walking-skeleton.

**Notes**:
- This is the v0.1.0 quality bar. Once these flows work, an external
  user can `pnpm create deckbake my-deck && cd my-deck && pnpm dev`
  and have a working deck.
- Restructuring examples is mostly file moves and one-line config
  edits. Watch for hidden assumptions about `slides/slides.md` paths
  in tests or `verify.sh`.

## Phase 9 — Mpleo-demos migration

**Status**: deckbake-side complete; mpleo-side end-to-end pending the
final green run with the real `MPLEO_SA_PASSWORD`. Migration shipped
in the mpleo-demos sibling repo (18 commits on its new orphan `main`;
`legacy/main` preserved). The recipe contract has no remaining gaps
against the canonical consumer's needs, and the two consumer-side
bugs surfaced during iteration are both fixed:
- the relative-URL gotos in `MpleoApp` now resolve against the
  page's tenant origin (mpleo-demos commit `ddff179`)
- env vars like `MPLEO_SA_PASSWORD` are forwarded plugin-side
  (deckbake `05b6e7b` + mpleo-demos `3a4f74c`)

With a placeholder password, slides 4 + 6's playwright recipes now
run for ~2m 10s each (the playwright default test timeout) instead of
~5s — confirming they navigate, fill the login form, and time out at
`waitForURL(/CockpitId=/)` because the credentials are wrong. A run
with the real password is expected to take 4 slides green-cascade
through slides 5, 7, 9, and finalize **8/8 recipes green**.

End-to-end status with placeholder password (most recent run):
- asciinema 2/2 green
- sqlcmd 1/4 green standalone; 3/4 still downstream-blocked
- playwright-bdd 0/2 — credential timeout, not a code defect

Iteration surfaced three deckbake-side fixes that shipped on `main`:
- `feat(cli): skip install when package is already resolvable`
  (`8ff70cf`) — lets file: deps + unpublished workspaces dogfood
  the CLI; the consumer's package.json file: links resolve before
  install runs.
- `fix(recipe-playwright-bdd): bump bundled image base v1.49.0 →
  v1.60.0` (`580db5e`) — the recipe's `@playwright/test`
  peerDependency was already `^1.60.0` but the Dockerfile pinned
  the old base, so playwright printed its "update the docker
  image" banner instead of running tests.
- `feat(recipe-playwright-bdd): plugin-level env on PlaywrightBddOptions`
  (`05b6e7b`) — closes the per-slide-env duplication gap. Consumers
  forward host secrets like `MPLEO_SA_PASSWORD` once in
  `deckbake.config.ts`; per-slide `recipe.env` still wins per key.

**Goal**: the canonical consumer (see USECASES.md) uses deckbake; its
`runner/` directory is deleted; the project lives at its repo root as
a Slidev+deckbake project (not the current "Slidev as subfolder"
inversion).

**Done when**:
- `mpleo-demos/runner/` is gone (~1500 LoC deleted).
- mpleo-demos's slides live at the repo root, not in a `slides/`
  subfolder.
- Project-specific Gherkin step impls live in a sibling workspace
  package (likely `bdd-steps/`), or co-located in `recipes/steps/`
  per Phase 10's redesign — whichever lands first.
- `mpleo-demos/slides/components/` is gone; Vue components come
  transitively from `@deckbake/recipe-*` packages. Project-specific
  extras (like `AsciinemaCastPicker.vue`) live in the deck-root
  `components/` folder, picked up by Slidev directly.
- All ~10 recipes in mpleo-demos's `slides.md` build green. The
  playwright-bdd slides use whatever shape Phase 10 lands — or stay on
  the provisional Phase-4 shape (path-pair config) if Phase 10 hasn't
  run yet.
- Timing summary parity with the existing runner (per-chapter +
  per-kind + total).
- mpleo-demos's Slidev dependency bumps to the major deckbake target
  (`^52.0.0`) as part of this work.
- Existing PS1 launcher scripts (`scripts/record-*.ps1`) are gone;
  `pnpm deckbake build` replaces them. `scripts/record-all.ps1`
  collapses to `pnpm build:deck`.

**Notes**:
- This phase is the real integration test. Bugs surfaced here become
  deckbake bugs, not consumer bugs.
- Stop here for v0.1.0. Consider extracting any reusable BDD helpers
  into a `@deckbake/bdd-helpers` package only after a *second*
  consumer appears — premature abstraction is the bigger risk.
- The migration may surface forcing pressure for Phase 10
  (playwright-bdd redesign). Don't block on it: migrate with the
  provisional shape, refine in Phase 10.

## Phase 10 — `recipe-playwright-bdd` proper redesign

**Status**: shipped (branch `phase-10-playwright-bdd-redesign`,
commits `6d8e3f0`..`732e43b`). Gated multi-recipe e2e
(`DECKBAKE_E2E=1 pnpm test:e2e:multi`) green.

**Goal**: a properly delimited `@deckbake/recipe-playwright-bdd` whose
plugin / consumer / driver boundaries are clearly drawn — what the
recipe owns, what the consumer brings, what the driver provides.

**Locked answers to the original open design questions**:

- **Path mapping → `PathPair` dies.** Container paths are fixed by
  image convention (`/work/features`, `/work/steps`, `/out`); host
  paths are fixed by deckbake convention (`recipes/`, `recipes/steps/`,
  `.deckbake/playwright-out/`). No host/container bookkeeping in the
  recipe API.
- **Runner image → recipe-owned, bundled inside the npm package.**
  The recipe ships a Dockerfile + entrypoint inside its npm package
  (`packages/recipe-playwright-bdd/image/`). Publishing to a registry
  (`ghcr.io/deckbake/playwright-runner:N`) is a future release-engineering
  step; the recipe is functional without it because the bundled
  Dockerfile is the build context.
- **BDD step library hosting → `recipes/steps/` is a workspace npm
  project.** Consumer authors `recipes/steps/package.json` listing
  step-impl deps (`playwright-bdd`, `@playwright/test`,
  `@cucumber/cucumber`, plus their extras like `mouse-helper`). The
  recipe's generated Dockerfile `COPY`s that package.json + runs
  `npm install` inside the container, so Linux-native node_modules
  are built per build. **Never bind-mounts consumer node_modules.**
  Referencing a published step package is just a dep in
  `recipes/steps/package.json` + `import` in a step file — symmetric
  with in-project steps.
- **Path defaults → unified convention, no recipe path options.**
  Features: `recipes/*.feature` (host) → `/work/features` (container).
  Steps: `recipes/steps/*.ts` (host) → `/work/steps` (container).
  Output: `.deckbake/playwright-out/` (host) → `/out` (container).
  All baked in; no `featuresDir` / `stepsDir` / `outDir` recipe
  options needed (advanced overrides via factory only).
- **Capability declarations → vocabulary expands to three.** Adds
  `compose-overrides` to `exec` + `interactive-shell`. Driver-compose
  declares `provides: ["exec", "interactive-shell", "compose-overrides"]`;
  recipe declares `requires.capabilities: ["compose-overrides"]`
  (transitively implies `exec`). Recipe is honestly compose-only;
  driver-local consumers fail validation with a clear message.
- **Reserved env prefix → drops entirely for this recipe.** Tag
  transport switches to positional arg: recipe execs
  `<entrypoint> <tag>`. No `DECKBAKE_TAG` env var. Consumer's `env:`
  block on the recipe (Phase 3 generic seam) is unchanged — verbatim
  passthrough for app-specific config like base URLs.

**Build flow** (consumer never sees a Dockerfile):

1. Recipe's `configResolved` writes
   `.deckbake/playwright-bdd.compose.yaml` (compose override) + a
   `.deckbake/playwright-runner/` build context. The compose override
   declares a `playwright` service with `build: { context:
   .deckbake/playwright-runner }` and the standard volume mounts.
2. Driver-compose's `buildStart` globs `.deckbake/*.compose.yaml` —
   new auto-discovery convention — and includes every match via
   `-f`. Runs `docker compose up -d --build` once. Compose's native
   build cache covers re-runs.
3. Recipe's `record()` execs
   `docker compose exec playwright /entrypoint.sh <tag>`. Output webm
   lands in the bind-mounted `/out` → `.deckbake/playwright-out/`,
   then the recipe copies it to the artifact path.

**Recipe API surface**:

```ts
// Factory — all optional with sensible defaults.
playwrightBdd({
  via: 'compose:playwright',                 // default
  image: '@deckbake/recipe-playwright-bdd',  // default (bundled);
                                             // override for ghcr.io once published
  outDir: '.deckbake/playwright-out',        // default
})
```

```yaml
# Slide frontmatter — feature OR gherkin, exactly one.
recipe:
  playwright-bdd:
    feature: cost-centers.feature
    tag: cost-centers                # optional; derived from filename
    artifact: cost-centers.webm      # optional; plugin convention
    env:                             # optional; passed verbatim to runner
      MPLEO_BASE_URL: http://web
```

**Consumer pattern recommendation** (documented, not enforced):
encode tenant routing as a Gherkin step (`Given I am in tenant "X"`),
not in the recipe's `env:` block. Cleaner narrative + per-scenario
flexibility.

**What `deckbake add playwright-bdd` scaffolds**:
- Installs `@deckbake/recipe-playwright-bdd` + recursive install of
  `@deckbake/driver-compose`.
- Appends to `slides.md` `addons:`.
- Creates `deckbake.config.ts` if absent — bootstrapped with
  `compose()` + `playwrightBdd()` entries.
- Creates `compose.yaml` if absent — **without** a playwright service
  (the recipe writes that service via auto-discovered override).
- Scaffolds `recipes/steps/package.json` (devDeps: playwright-bdd,
  @playwright/test, @cucumber/cucumber).
- Scaffolds `recipes/steps/landing.steps.ts` (sample) +
  `recipes/landing.feature` (sample feature).
- Adds `recipes/steps` to `pnpm-workspace.yaml` (if pnpm detected).
- Appends `.deckbake/` to `.gitignore`.
- Appends example slide.

**Done when**:
- Locked decisions reflected in BUILD-MODEL.md, UX.md, AUDIT.md.
- `core` validates the new `compose-overrides` capability.
- `driver-compose` globs `.deckbake/*.compose.yaml` and declares
  `provides` includes `compose-overrides`.
- `recipe-playwright-bdd` restructured: PathPair removed; bundled
  Dockerfile + entrypoint under `image/`; writes override at
  `configResolved`; execs via compose at `record()`; unit tests cover
  the generator + the exec flow.
- CLI `add playwright-bdd` implements the scaffold flow above.
- `examples/multi-recipe/` migrates: `playwright/` subdir deleted;
  `features/` flattened into `recipes/`; `steps/` becomes the workspace
  npm project `recipes/steps/`; `compose.yaml` loses its playwright
  service.
- Gated e2e (`DECKBAKE_E2E=1`) green end-to-end.
- Local merge to `main`.

**Forcing function** (per the original Phase 10 note): the diff against
mpleo-demos's `docker/playwright/` + `browser/` shows the new shape
collapses their setup — `browser/{package.json, playwright.config.ts,
lib/, steps/}` + `docker/playwright/{Dockerfile, entrypoint.sh}` →
`recipes/{*.feature, steps/{package.json, lib/, *.ts}}`. No
Dockerfile, no second package.json. The abstraction makes their setup
simpler, not worse — passes the test.

**Notes**:
- Phase 10 ships the design + first-party implementation. mpleo-demos
  migration (Phase 9) consumes it; Phase 9 may surface refinements.
- The published image (`ghcr.io/deckbake/playwright-runner:N`) is a
  *future optimization*. Today the recipe ships the Dockerfile source
  inside the npm package and docker builds it locally. When CI
  publishing lands, the bundled Dockerfile's `FROM` line gets pinned
  to the published image and the build collapses to just installing
  consumer extras — same recipe, faster cold builds.
- The recipe becoming compose-only is an intentional trade. Heavy
  browser stacks belong in containers. If a real demand for a
  local-only browser-recording recipe surfaces, it lands as a
  *different* recipe (e.g. `recipe-playwright-local`) rather than
  bending this one.

## Phase 11 — CLI output UX overhaul

**Status**: shipped (branch `main`, commits `bd1a38a` Phase 1 →
`350a781` Phase 2 → `e900e19` Phase 3 → `60322f9` Phase 4).

**Goal**: every command's output goes from flat monochrome `[deckbake]`
/ `==>` lines to a sectioned, glyphed, TTY-aware UI. The big-ticket
fix is the build command's per-recipe row — previously a 5-10 minute
silent stretch between buildStart and the timing summary, now a live
`[x/y] ⠹ <label> [<kind>] <elapsed>` spinner with a transient sub-row
streaming what's running inside the recipe.

**Done when** (all green on the workspace's 193-test suite):
- A shared `Logger` interface in `@deckbake/core` exposes `step` /
  `info` / `success` / `notice` / `warn` / `error` / `section` /
  `startTask` (returning a `TaskHandle` with `update` / `detail` /
  `succeed` / `fail`).
- The interface is TTY-aware: TTY mode runs an in-place Braille spinner
  + ANSI colour glyphs (✓/✗/⚠/›); non-TTY mode falls back to one line
  per discrete event for CI grep-ability.
- The four scaffold commands (`init` / `add` / `remove` /
  `scaffold-playwright-bdd`) all flow through the shared logger, drop
  their private `log(opts, msg)` helpers, and use `section()` headers
  + `success` / `notice` sub-lines instead of flat `==>` prefixes.
- `deckbake build` opens a `startTask` per recipe with
  `{index, total, kind}`, succeeds/fails it inline, and finalises with
  a slimmed-down `─── Summary ───` block (per-kind rollup + total,
  with `(✗ N failed)` annotations).
- `driver-compose` wraps `compose up --wait` and `compose down` in
  their own `startTask`s. The up-task's sub-row streams `Container
  <name> Healthy` events parsed from compose's own stderr.
- Recipes can surface in-recipe progress via `ctx.task?.detail(...)`:
  - `recipe-asciinema` forwards each parsed tape `Instruction` (typed
    commands → `› <text>`, expects → `· expect /<pattern>/`).
  - `recipe-playwright-bdd` line-buffers the runner's stdout (via the
    new `ExecOptions.onStdout` callback) and forwards `Running N test`
    / scenario markers / gherkin step prefixes.
- `--silent` on every command emits zero stdout/stderr. No new test
  snapshots constrain the format; rough shape covered by 20+ new
  cases in `logger.test.ts`.

**Notes**:
- Hand-rolled ANSI helpers; no `picocolors` / `ora` / `chalk` /
  `listr` deps added. The spinner is ~30 LoC; colourisers are ~10.
- `PipelineContext.task?: TaskHandle` is the new plugin entrypoint
  for sub-progress. Recipe authors should treat `ctx.task` as
  optional — it's only set inside `record()`, not during
  `configResolved` / `buildStart` / `recipeStart`.
- `RunOptions.failFast: boolean` was added on a parallel branch
  during this phase (not by this work). Propagated through
  `DEFAULT_RUN_OPTIONS` and the workspace test fixtures.
- Smoke target: `examples/multi-recipe` — bakes the same code paths
  as mpleo-demos (asciinema + sqlcmd + playwright-bdd + compose
  driver + compose-overrides discovery) in ~1-2 min on cached images.
