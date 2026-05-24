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

## Phase 4 — Plugin/consumer boundary cleanup

**Status**: not started.

**Goal**: stop leaking plugin internals into the consumer's Dockerfile
and compose.yaml. A consumer who adopts `recipe-asciinema` (or
`recipe-playwright-bdd`, or `recipe-sqlcmd`) should not have to encode
the recorder's `PS1` requirements, pin the right pip package, or
remember which env vars neutralise pagers. Today, they do.

**The issues, concretely**:

The walking-skeleton's
[Dockerfile](examples/walking-skeleton/Dockerfile) was supposed to be
the consumer's file. Look at what is actually in it:

- `apt install asciinema python3 python3-pip` + `pip install
  asciinema-automation==0.2.2` — the recording stack itself. Pure
  recipe-asciinema concern.
- `PS1='\n>>> '`, `PS2`, `HISTFILE=/dev/null`, `unset PROMPT_COMMAND` —
  exists *only* because `asciinema-automation`'s expect-loop hardcodes
  this prompt shape. Pure plugin contract.
- `PAGER=cat`, `GIT_PAGER=cat`, `LESS=FRX` — neutralising pagers
  because asciinema-automation hangs on a TTY pager. Pure plugin
  contract.
- `TERM=xterm-256color`, `COLORTERM=truecolor` — recorder terminal
  env, not the application's.
- `corepack enable && corepack prepare pnpm@11.1.3`, recursive
  `node_modules` cleanup, `pnpm install --frozen-lockfile` — deckbake
  workspace plumbing, not consumer-shaped.

The smoking gun: [examples/multi-recipe/recorder/Dockerfile](examples/multi-recipe/recorder/Dockerfile)
opens with `# Recorder image — lifted from
examples/walking-skeleton/Dockerfile.` Two examples, two near-identical
Dockerfiles, because there is no plugin-provided primitive. Every new
consumer copies again or gets it subtly wrong.

A second instance of the same leak: the `mounts:` table in
[deckbake.compose.config.ts](examples/walking-skeleton/deckbake.compose.config.ts)
**must mirror** `volumes:` in
[compose.yaml](examples/walking-skeleton/compose.yaml). Two files, one
shared truth, no tool checking. The plugin contract says "tapes live
under `<deck.dir>/<tapesDir>`" — the consumer translates that into a
bind-mount AND a `mounts:` entry by hand. A typo silently records
nothing (the Phase 2 "runtime guarantees artifact parent dir exists"
guarantee was added precisely because asciinema-automation exits 0 in
that case).

A third: every recipe-using container needs deckbake itself installed
somehow. The walking-skeleton handles this by bind-mounting the entire
workspace and running `pnpm install` inside the container build. A
real consumer would not want that shape, but there is no other
documented option.

**What "fixed" looks like**:

- A consumer wires up what they own (their app, their CLI tools, their
  service stack). The plugin owns the rest.
- When a consumer's deployment is out of sync with a plugin's
  expectations (missing mount, wrong volume target, wrong base image),
  the failure mode is loud and early — not "asciinema-automation
  silently exits 0 because the dir was missing."
- A plugin update can change recording internals (Phase 7's asciinema
  port being the obvious case) without requiring a coordinated edit
  across every consumer's Dockerfile.

**Open design questions** (do not lock in yet):

- **Where does the plugin-provided container surface live?**
  Candidates: a published base image
  (`ghcr.io/deckbake/recipe-asciinema:debian-v2`), a Dockerfile
  fragment shipped in the package and `COPY --from=`'d, an on-the-fly
  image built by `driver-compose`. Each has trade-offs (publishing
  pipeline, base-image lock-in, build-time cost).
- **How does the plugin declare its compose requirements?** Possible
  shapes: plugin returns a manifest from `configResolved` (e.g.
  `{ requires: [{ host: 'tapes', container: '<workdir>/tapes' }] }`)
  and `driver-compose` asserts at `buildStart`. Or a plugin-side
  rewriter against a compose template. Or no codified contract —
  `deckbake doctor` reads both files and diffs.
- **How does the consumer extend the plugin-provided container?**
  If the consumer needs their CLI / psql / their app-specific tools
  inside the recording shell, the obvious shape is `FROM
  <plugin-image>` — but that locks them into the plugin's base distro
  choice, which may conflict with their app stack.
- **What is still genuinely consumer-owned?** Almost certainly: their
  app container, their DB container, project-specific bind-mounts,
  app-level env. Maybe: choice of recorder base distro. Probably not:
  any of the bash/PS1/pager/asciinema-pin lines.
- **Does this phase block on Phase 7?** Some leaks (the bash-expect
  lines, the python pin) literally disappear when asciinema-automation
  is replaced by the Node port. Worth deciding whether to do the
  abstraction work against the current Python toolchain or wait for
  the cleaner Node-port surface.

**Forcing function**: USECASES.md describes the canonical first
consumer's setup. Before locking any design here, diff a draft against
mpleo-demos's actual Dockerfile and compose.yaml. If the abstraction
makes their setup *worse* or requires them to fight it, the
abstraction is wrong.

**Notes**:
- Standing project rule (CLAUDE.md, Phase 6 "Notes"): "wait for the
  second consumer before abstracting." Walking-skeleton, multi-recipe,
  and mpleo-demos already produce three near-identical Dockerfiles —
  that is the second-consumer signal that justifies this phase. But it
  is still easy to invent a four-layer plugin-image registry no
  consumer actually wanted; stay close to the leak you're fixing.
- Phase 6 (mpleo-demos migration) is the real integration test for
  whatever lands here. If this phase makes that migration harder, it
  is wrong.

## Phase 5 — CLI scaffolding (`new` / `init` / `add`)

**Status**: not started.

**Goal**: a consumer can bootstrap a deckbake project (or add deckbake
to an existing Slidev deck, or add a recipe to an existing deckbake
project) without copying the walking-skeleton by hand and reading
PHASES.md.

**Commands sketched (not yet specified)**:

- `deckbake new <dir>` — scaffold a fresh project: `package.json`,
  `deckbake.config.ts`, `slides/slides.md`, a chosen driver + at least
  one recipe, build/dev scripts. Includes whatever plugin-provided
  container surface lands in Phase 4.
- `deckbake init` — additive variant: run inside an existing Slidev
  deck, write `deckbake.config.ts`, patch `slides.md`'s `addons:`
  headmatter, add deckbake deps. Don't clobber anything the consumer
  already has.
- `deckbake add <plugin>` — extend an existing deckbake project with
  another recipe (e.g. `deckbake add recipe-playwright-bdd`): install
  the package, append to `deckbake.config.ts` `plugins:`, append to
  `slides.md` `addons:`, scaffold any required plugin assets.

**The motivating problem**:

Today, someone who wants to use deckbake reads PHASES.md, opens the
walking-skeleton, and copies four files by hand:

- `package.json` (correct deps, correct scripts)
- `deckbake.config.ts` (correct driver, correct recipe, correct `via:`
  strings)
- `slides/slides.md` (correct `addons:` headmatter — easy to miss, and
  Slidev fails silently if you do)
- `Dockerfile` + `compose.yaml` (the leaky-abstraction concerns from
  Phase 4)

CLAUDE.md flags an unavoidable duplication: "a consumer deck lists
each recipe plugin twice — once in `slides.md` headmatter `addons:`
and once in `deckbake.config.ts` `plugins:`." That paper-cut is
exactly what `add` would neutralise: name the plugin once, the CLI
edits both files.

**Open design questions** (do not lock in yet):

- **Ordering vs Phase 4**: this phase intentionally lands after
  Phase 4 because the scaffolder's output is only as good as the
  underlying abstraction. If `new` is built against today's
  Dockerfile, it codifies the leak. If Phase 4 changes the surface,
  `new` is rewritten.
- **`init` vs `new`**: one command with a flag, or two distinct
  commands? mpleo-demos's case is `init` (working Slidev deck, adopt
  deckbake incrementally). A fresh consumer is `new`. Worth checking
  whether they diverge enough to warrant two commands.
- **Config-file editing**: AST-editing `deckbake.config.ts` and
  `slides.md` frontmatter is doable but fragile (user comments,
  formatting). Two camps: format-preserving edits, or "regenerate
  from a manifest the user keeps."
- **What does `add` scaffold beyond the package?**
  `recipe-playwright-bdd` needs a `features/` dir and a runner image.
  `recipe-sqlcmd` needs a SQL dir. Should `add` scaffold these, or
  stop at package install + config wiring?
- **Interactivity**: prompt for missing choices (driver: local/compose?
  recipes: which subset?) or fully flag-driven? Slidev's own
  scaffolder is prompt-driven; staying consistent is probably right.

**Notes**:
- This phase is the "polish for v0.1.0 ship" complement to Phase 6.
  If Phase 6 succeeds, the bare consumer story is "follow a 5-step
  doc and copy-paste"; this phase moves it to "run one command."
- `add` is optional for v0.1.0 if it complicates things. `new` +
  `init` are the floor.

## Phase 6 — Mpleo-demos migration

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
  doesn't leak into runtime. The Phase 4 plugin-image story should
  consider shipping a prebuilt recorder image so consumers don't pay
  this build cost.
- **No echo-disable / no-echo-wait directive yet**: per-char "type then
  wait for echo" matches pexpect's default. Tapes that disable echo
  (`stty -echo`) must use `#$ sendcharacter` (raw, no echo wait), same
  as in the Python original.

**Notes**:
- Tape DSL is preserved verbatim — existing mpleo-demos and
  walking-skeleton tapes work without edits.
- The Dockerfile leaks (PS1='\n>>> ', PAGER neutralisation,
  asciinema-automation pin) called out in Phase 4 are *gone for
  recipe-asciinema*. Phase 4's remaining work is now about consumer
  image discovery, not undoing this one plugin's expect-loop quirks.
