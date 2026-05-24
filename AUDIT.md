# Package audit (working doc, not committed yet)

> Sibling to [UX.md](UX.md) and [BUILD-MODEL.md](BUILD-MODEL.md).
> What in `packages/*` survives the UX rework, what gets edited, what
> needs to be written. Drives the rework-vs-restart decision.

## TL;DR

**Rework on a branch.** Not a restart. ~70% of the existing code
survives unchanged or with trivial edits (subdir constants, default
paths). The plugin contract in [packages/core/src/types.ts](packages/core/src/types.ts)
is correct as-is — BUILD-MODEL.md's "no type changes needed" verdict
is accurate. The CLI grows substantial new surface (`init`, `add`,
`remove` + addons-driven discovery + plugin metadata), but the core
runtime stays.

Two new packages to write: `@deckbake/recipe-node-script` and
`create-deckbake`. Everything else is incremental.

## Per-package verdicts

### `@deckbake/core` — survives, light edits

| File | Verdict | Why |
|---|---|---|
| [types.ts](packages/core/src/types.ts) | Survives unchanged | Plugin contract is correct (BUILD-MODEL.md verdict). `ServiceHandle.interactiveShellPrefix` is already the runtime side of the `interactive-shell` capability — capability declarations live in package.json metadata, not in the type. |
| [runtime.ts](packages/core/src/runtime.ts) | Survives unchanged | Linear iteration in deck order, lifecycle dispatch in registration order — matches our model exactly. |
| [parser.ts](packages/core/src/parser.ts):22 | Edit: `publicDir` default `'slides/public'` → `'public'` | Project-root model; deck lives at root, not in `slides/`. |
| [extract-recipe.ts](packages/core/src/extract-recipe.ts) | Survives unchanged | Single-kind-key validation is right; pre-existing `artifact:` hoisting still useful. |
| [resolve-artifact.ts](packages/core/src/resolve-artifact.ts):12 | Edit: hardcode subdir to `'deckbake'` (or hardcode in core, ignore plugin-supplied) | Unified output convention from UX.md. Each recipe still passes its own `ext`; subdir is no longer plugin-variable. |
| [services.ts](packages/core/src/services.ts) | Survives unchanged | ServiceRegistry shape is fine. |
| [context.ts](packages/core/src/context.ts):88-93 | Light cleanup | The "resolve against `process.cwd()`, not `deck.dir`" comment becomes moot under the new layout (cwd ≈ deck.dir at project root). Can simplify. |
| logger.ts (not read) | Presumed survives | No reason to touch. |

**New feature needed in core:** addons-driven plugin loading. Today,
plugins are constructed by the user in `defineConfig({ plugins: [...] })`.
Under the new UX, when a recipe package is listed in `slides.md addons:`
and no explicit registration exists in `deckbake.config.ts plugins:`,
core needs to:
1. Read the deck's headmatter `addons:` list (already in
   `deck.headmatter`).
2. For each entry, dynamically import the package, read its
   `deckbake:` metadata, call the factory if `autoWire: true`, and
   register the result.
3. Skip if already explicitly registered (explicit wins).

This is genuinely new code. ~100 lines plus tests.

### `deckbake` (metapackage + CLI) — CLI needs major additions

| File | Verdict | Why |
|---|---|---|
| [cli.ts](packages/deckbake/src/cli.ts):21 | Edit: `--deck` default `'slides/slides.md'` → `'slides.md'` | Project-root model. |
| [cli.ts](packages/deckbake/src/cli.ts):52-55 | Edit: missing `deckbake.config.ts` is no longer fatal | Optional under new UX. |
| [cli.ts](packages/deckbake/src/cli.ts) | Add: `init`, `add`, `remove` subcommands | New surface — see UX.md "deckbake add / deckbake remove". |
| [index.ts](packages/deckbake/src/index.ts) | Survives unchanged | Re-exports only. |
| [package.json](packages/deckbake/package.json) | Edit: keep `driver-local` as transitive dep | Already correct per UX.md. |

**The new subcommands** are roughly: `init` ≈ install `deckbake` +
`recipe-node-script`, append to slides.md, write example script, edit
package.json. `add` ≈ install package + read its `deckbake:` field,
edit `addons:`/config.ts based on `autoWire`. `remove` ≈ reverse.

Substantial work but mechanical — file-edit + npm-exec orchestration,
no new abstractions.

### `@deckbake/driver-local` — survives, needs `interactiveShellPrefix` + capability metadata

[index.ts](packages/driver-local/src/index.ts):14-19 publishes
`local:host` with `exec` but no `interactiveShellPrefix`. For
asciinema parity (pty-driven recording on the host), the local driver
needs to publish a prefix — empty array `[]` is the right value (the
recipe spawns the shell directly when prefix is empty). Small
addition.

`package.json` needs `deckbake.provides: ["exec", "interactive-shell"]`
added.

Otherwise survives unchanged.

### `@deckbake/driver-compose` — survives, needs capability metadata + override glob (Phase 10)

[index.ts](packages/driver-compose/src/index.ts) is in good shape.
Notable:
- Publishes both `exec` and `interactiveShellPrefix` on each service
  handle. ✓
- Bind-mount translation (lines 105–161) transparently rewrites host
  paths in exec args. Not a separately-named capability — it's
  invisible support that makes `exec` work cleanly across containers.
- Dry-run short-circuit (line 44) is a nice touch.

`package.json` needs
`deckbake.provides: ["exec", "interactive-shell", "compose-overrides"]`.
Phase 10 adds the third string: driver-compose globs
`.deckbake/*.compose.yaml` at `buildStart` and `-f`s every match
alongside the consumer's main compose.yaml. Auto-discovery convention;
recipes (today: recipe-playwright-bdd) write their service definitions
there without consumer-side wiring.

The mount-translation behaviour stays internal; no capability name
for it (recipes never have to know about it).

**(Done in UX.md):** the goal-deck config sketch now matches the real
driver shape — flat `services: ['recorder', ...]` array and explicit
`mounts:` for path translation. Previously it incorrectly showed a
richer object form that the driver doesn't accept.

### `@deckbake/recipe-asciinema` — survives, needs `inline:` support + capability metadata

[index.ts](packages/recipe-asciinema/src/index.ts):

| Change | Where | Why |
|---|---|---|
| Add `inline:` option | Validate + record | Mirrors sqlcmd/playwright-bdd; UX.md inline-content convention. |
| Default `tapesDir`: `'tapes'` → `'recipes'` | Line 23 | Unified inputs. |
| `ARTIFACT_DEFAULTS.subdir`: `'casts'` → `'deckbake'` | Line 20 | Unified outputs. |
| `package.json` `deckbake.requires.capabilities: ["exec", "interactive-shell"]` | new | Capability declaration; will be validated at configResolved. |

components/AsciinemaCast.vue (not read) presumably survives. The
asciinema-player can render `.cast` files served from any path — only
the URL changes.

### `@deckbake/cast-recorder` — survives unchanged

Internal lib for recipe-asciinema (Phase 7 Node port of
asciinema-automation). No changes needed.

Could be folded into `@deckbake/recipe-asciinema` if we want fewer
packages, but no urgent reason. Keeping it separate makes the
"node-port-of-asciinema" useful as a standalone lib for anyone who
wants it.

### `@deckbake/recipe-sqlcmd` — survives, path-default tweaks + capability metadata

Already supports `inline:` + `file:` exactly-one-of (lines 53–80). ✓
Already driver-neutral via `via:`. ✓

| Change | Where | Why |
|---|---|---|
| Default `queriesDir`: `'queries'` → `'recipes'` | Line 43 | Unified inputs. Frontmatter field probably stays `file:` for clarity. |
| `ARTIFACT_DEFAULTS.subdir`: `'sql'` → `'deckbake'` | Line 40 | Unified outputs. |
| `package.json` `deckbake.requires.capabilities: ["exec"]` | new | Capability declaration. |

### `@deckbake/recipe-playwright-bdd` — Phase 10 full restructure

Phase 10 lands the proper redesign deferred from earlier audits. The
recipe inverts: instead of being a thin glue layer over consumer-supplied
runner image + Dockerfile + entrypoint, it owns the runtime end-to-end
and the consumer brings only features + step impls.

Changes from the pre-Phase-10 shape:

| Change | Why |
|---|---|
| `PathPair` type **deleted** | Container paths fixed by image conventions (`/work/features`, `/work/steps`, `/out`); host paths fixed by deckbake conventions. No host/container bookkeeping. |
| `featuresDir` / `stepsDir` / `outDir` options **deleted from factory** | Same — convention-over-config. Advanced overrides could return later if a real consumer demands. |
| Bundle Dockerfile + entrypoint under `packages/recipe-playwright-bdd/image/` | Recipe owns the build context. Today it ships inside the npm package; future optimization publishes to `ghcr.io/deckbake/playwright-runner:N` and the bundled Dockerfile pins to it. |
| `configResolved` hook writes `.deckbake/playwright-bdd.compose.yaml` + `.deckbake/playwright-runner/` build context | Compose override discovered by driver-compose's glob. |
| `record()` execs `docker compose exec playwright /entrypoint.sh <tag>` (positional arg, no env transport) | Tag transport drops `DECKBAKE_TAG` env. Plugin-internal contract. |
| `package.json` `deckbake.requires.capabilities: ["compose-overrides"]` | Honest declaration replacing the provisional `["exec"]`. Transitively implies `exec`. |
| `package.json` `deckbake.autoWire: true` | Recipe now has sensible defaults end-to-end. No more required factory config. |
| `package.json` `deckbake.configHint`: `"playwrightBdd({ via: 'compose:playwright' })"` | Minimal hint — everything else defaults. |

Consumer-facing API after Phase 10:

```ts
// Factory — all optional.
playwrightBdd({ via?: 'compose:playwright', image?, outDir? })
```

```yaml
recipe:
  playwright-bdd:
    feature: cost-centers.feature   # OR gherkin: |
    tag: cost-centers               # optional
    artifact: cost-centers.webm     # optional
    env:                            # optional; verbatim passthrough
      MPLEO_BASE_URL: http://web
```

**Earlier hand-wringing about a `BrowserRunner` capability was a
fiction.** Phase 10's honest answer turned out to be a different
capability: `compose-overrides`, naming the driver's ability to load
recipe-supplied service definitions.

## What's missing (needs to be written)

### `@deckbake/recipe-node-script` (new)

The default recipe per UX.md. Approximate shape:

```ts
// kind: 'node-script'
// options: { via?, scriptsDir?, script | inline }
// captures stdout (ANSI codes preserved) into public/deckbake/<name>.txt
// ships <ScriptOutput> Vue component that ANSI-decodes to styled <pre>
```

Plus a `<ScriptOutput>.vue` component using something like
`anser` or `ansi-to-html` for the ANSI → HTML conversion.

Probably the smallest of the four recipes. ~200 lines plus tests.

### `create-deckbake` (new)

The entry point for `pnpm create deckbake`. Wraps
`pnpm create slidev@latest`, cd's into the result, runs
`deckbake init`. Pure orchestration; ~50 lines.

### CLI: `init`, `add`, `remove`

Already covered in the deckbake metapackage row above.

### Core: addons-driven loading

Already covered in the core row above.

### Plugin metadata: `deckbake:` field

Each first-party recipe + driver needs a `deckbake:` block added to
its `package.json`. Mechanical edit; ~5 packages × 5 lines each.
Includes the capability declarations summarised below.

### Capability validator in core

New ~30-line function called from `configResolved`: walk every
plugin's `deckbake.requires.capabilities`, walk every driver's
`deckbake.provides`, ensure the requirement is satisfied. Clear error
on mismatch naming the recipe and the missing capability.

### Capability declarations summary

| Package | `provides` | `requires.capabilities` |
|---|---|---|
| `@deckbake/driver-local` | `["exec", "interactive-shell"]` | — |
| `@deckbake/driver-compose` | `["exec", "interactive-shell", "compose-overrides"]` | — |
| `@deckbake/recipe-node-script` | — | `["exec"]` |
| `@deckbake/recipe-asciinema` | — | `["exec", "interactive-shell"]` |
| `@deckbake/recipe-sqlcmd` | — | `["exec"]` |
| `@deckbake/recipe-playwright-bdd` | — | `["compose-overrides"]` |

## What gets deleted

- [examples/walking-skeleton](examples/walking-skeleton/) and
  [examples/multi-recipe](examples/multi-recipe/) — restructure
  per UX.md ("examples stay as integration fixtures"). They keep
  living here, but each becomes a self-contained Slidev project at
  its own root (not `slides/` subfolder inside the example).
- [slides/](slides/) at the repo root — UX.md says this goes away.
  Currently just artefact dump; nothing of value to migrate.

No package is deleted.

## Rework vs restart: rework

Reasons:

1. **The plugin contract is right.** No type changes needed. Same
   `DeckbakePlugin`, same `PipelineContext`, same lifecycle hooks.
2. **The recipes are well-shaped.** All three (asciinema, sqlcmd,
   playwright-bdd) already implement inline+file, driver-neutral
   exec, exactly-one-of validation. The only changes are path
   defaults and output subdir.
3. **The drivers are correct.** `driver-compose`'s mount translation
   is the cross-driver path-rewriting we need. `driver-local` is
   tiny. Neither needs rework.
4. **The CLI surface that exists (`build`) is fine.** New surface is
   additive: `init`, `add`, `remove`. The existing `build` keeps
   working.

The 70%-survives estimate breaks down roughly as:
- Core: 90% survives + small new feature (addons loading).
- Drivers: 100% survives.
- Recipes: 90% survives (3 lines of edits per recipe).
- CLI: 60% survives + major additions (init/add/remove).
- New packages: 100% new (~250 lines total).
- Examples: restructured but content survives.

## Where this work lands

The work breaks into discrete phases planned in
[PHASES.md](PHASES.md) (phases 4 onwards). At a glance:

- **Phase 4** — capability model + unified paths (foundation edits to
  existing packages).
- **Phase 5** — addons-driven loading + `@deckbake/recipe-node-script`.
- **Phase 6** — CLI: `init` / `add` / `remove`.
- *Phase 7 — DONE (asciinema Node port, shipped).*
- **Phase 8** — `create-deckbake` + examples restructure.
- **Phase 9** — mpleo-demos migration.
- **Phase 10** — playwright-bdd proper redesign (deferred).

See PHASES.md for each phase's goal, work items, and done-when.

## Open follow-ups

- **`ArtifactDefaults` shape.** Currently `{ subdir, ext }`. Under
  unified outputs, `subdir` is always `'deckbake'` — should we drop
  it from the contract (core hardcodes it), or keep it as an escape
  hatch? Lean toward keeping the type, defaulting `subdir`.
- **The `<deckbake>/components/` folder.** When `examples/*` migrate
  to project-root, the consumer can put project-specific Vue
  components (e.g. mpleo's `AsciinemaCastPicker.vue`) in
  `components/` at the deck root. Slidev already picks these up; no
  deckbake-side work needed. Worth noting in UX.md.
- **First-party short-name resolution for `deckbake add`.** "Try
  `@deckbake/recipe-X`, fall back to `@deckbake/driver-X`" — fine,
  but document the precedence in case of clashes (none today, but
  someone could publish `@deckbake/recipe-compose` someday).
