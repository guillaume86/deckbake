# Build model (working doc, not committed yet)

> Sibling to [UX.md](UX.md). UX.md is consumer-facing — what the user
> sees and types. This doc is the runtime/execution model — how
> recipes compose, what shared state means, and what the plugin
> contract has to support. Motivated by the goal deck
> ([mpleo-demos](C:/Users/GUI.LECOMTE/source/repos/mpleo-demos)), but
> the questions generalise.

## The three questions

The doc exists to answer three open questions surfaced while sketching
mpleo-demos's migration:

1. **Is "drivers" the right abstraction?** Or are we papering over
   something messier with a clean-sounding name?
2. **How do we model lifetime and shared state across recipes?** The
   goal deck mutates a SQL database across nine slides; later slides
   query state that earlier slides created.
3. **What mental model fits us?** Notebooks (state accumulates across
   cells) and Docker builds (layers produce artefacts and depend on
   prior layers) are both candidates. Docker is the better match.

## The goal deck, shaped honestly

Nine slides, each with a `recipe:` block. The dependency chain is
linear and load-bearing:

```
1. (title — no recipe)
2. tape: branches-new.sh        creates two branch DBs in mssql
3. sql: ...branches             queries those DBs                 ← needs (2)
4. gherkin: ... cost-centers    Playwright authors a SysTable in DB#1
5. sql: ...TableId DB#1         queries (4)'s row                 ← needs (4)
6. gherkin: ... contract-allow  Playwright authors in DB#2
7. sql: ...collision            queries (4)+(6)                   ← needs (4),(6)
8. tape: consolidate.sh         runs `mpleo branch rebase`        ← needs (4),(6)
9. sql: ...rebase-result        queries renumbered row            ← needs (8)
```

Concretely: across slides 2–9 there is exactly one mssql instance and
exactly one Mpleo workspace, mutating as the deck plays. Re-running
just slide 9 in isolation requires (2,4,6,8)'s effects to be present
first. There is no "stateless per-recipe" path through this deck.

The existing mpleo runner handles this by keeping the compose stack
**stay-alive** between recipes (`DECK_MODE=1`,
[recorder.ts](C:/Users/GUI.LECOMTE/source/repos/mpleo-demos/runner/exec/recorder.ts):17–23).
`docker compose up` once at the start; recipes `compose exec` into
running services; `docker compose down -v` once at the end. The
shared state lives in the long-running containers, not in any deckbake
abstraction.

## Are drivers the right abstraction?

**Yes, with a clarified job description.** Today's CLAUDE.md frames
drivers as "things that publish typed capabilities into
`ctx.services`." That undersells them. In practice, a driver is two
things:

1. **The lifecycle owner of shared infrastructure** — it brings the
   environment up at `buildStart`, keeps it alive while recipes run,
   tears it down at `buildEnd`.
2. **A service registry** — once up, it publishes capability handles
   (a recorder pty, a playwright runner, a sqlcmd connection) that
   recipes consume via `via:`.

The driver is the natural home for "what's shared across recipes"
because *it owns the thing the recipes mutate*. The compose driver
owns the docker stack; the local driver owns the host shell.
Long-running state is whatever the driver's infrastructure holds onto.

This is already what the plugin contract supports (`buildStart`,
`buildEnd`, `recipeStart`, `recipeEnd` hooks fire at the right
moments). The change we need is documentation, not types: rename
"driver = service publisher" in CLAUDE.md to "driver = lifecycle owner
of shared infrastructure, which also publishes services from it."

What a driver is **not**: a per-recipe sandbox. There is no `driver-
oneshot` that spins a fresh container per recipe — that was a
mode the mpleo runner had, but the layered-build mental model below
makes it redundant. If a recipe wants an ephemeral environment, the
recipe runs `docker run --rm` inside its `record()` itself, using the
host service the local driver publishes. Drivers are heavyweight; not
every recipe needs one.

## Cross-driver recipes: one package or flavoured packages?

A recipe records terminal sessions (asciinema), or it queries a SQL
database (sqlcmd), or it runs Playwright. The thing it does is mostly
driver-agnostic. The *environment* it runs in (local shell vs.
compose container vs. devcontainer vs. k8s) differs across drivers.

Question: do we ship one `recipe-asciinema` that handles every driver,
or `recipe-asciinema-local` + `recipe-asciinema-compose` + …?

### Driver-neutral (chosen)

One recipe per kind. The recipe consumes named capabilities published
by whichever driver the consumer wires up. The driver-recipe seam is a
small, enforced capability contract:

**Capability vocabulary today (three strings):**

- **`exec`** — "run this argv with these env vars in this service and
  give me back stdout/stderr/exit-code." Universal: every driver
  provides it. Every recipe consumes it.
- **`interactive-shell`** — "give me an argv prefix that, when
  prepended to a logical shell command, dispatches it interactively
  with a pty attached." Used by recipe-asciinema to drive a pty from
  the host side. driver-compose returns
  `['docker', 'compose', ..., 'exec', '-it', svc]`; driver-local
  returns `[]` (empty — the recipe spawns the shell directly).
- **`compose-overrides`** — "I accept recipe-supplied compose service
  definitions and include them in my shared infrastructure." Used by
  recipe-playwright-bdd (Phase 10), which writes a compose override
  to `.deckbake/playwright-bdd.compose.yaml` at `configResolved`;
  driver-compose globs `.deckbake/*.compose.yaml` at `buildStart` and
  `-f`s every match. Only driver-compose provides it today; a future
  driver of similar shape could too.

That is the entire capability set, intentionally. New strings are
added only when a *real* recipe needs to depend on a non-universal
capability — CLAUDE.md's "resist over-designing the plugin contract"
applies double here.

**How enforcement works:**

- Each driver's `package.json` declares
  `deckbake.provides: ["exec", "interactive-shell"]`.
- Each recipe's `package.json` declares
  `deckbake.requires.capabilities: ["exec", ...]`.
- At `configResolved`, core walks the registered drivers and verifies
  every required capability is provided by at least one. Mismatch →
  clear error before any `record()` runs:
  `"recipe-asciinema needs 'interactive-shell'; no registered driver
  provides it"`.

The runtime `ServiceHandle` shape (free-form bag with optional fields
like `exec`, `interactiveShellPrefix`) does **not** change. Capabilities
are a metadata layer for validation and discovery, not a new type
system. This is how GitHub Actions and pytest fixtures scale — small,
named contracts, big ecosystem of producers/consumers.

### Flavoured-per-driver (rejected as default)

N recipes × M drivers = a package per intersection
(`recipe-asciinema-local`, `recipe-asciinema-compose`, …). Each
flavour can take shortcuts and bake in driver-specific defaults.

**Cost:** package proliferation. Third-party recipe authors either
ship 3–6 variants or pick one driver and document "local-only,"
narrowing the ecosystem. Discovery for consumers is worse — "which
flavour do I want?" before they understand drivers.

**When it's still the right call:** if the capability contract for a
given recipe would be uglier than two packages (lots of methods, big
heterogeneous payloads, irreconcilable lifecycle differences), ship
flavours instead of fighting the abstraction. Probably never for v1.

### What the three known recipes look like

| Recipe | `requires.capabilities` | Notes |
|---|---|---|
| `node-script` | `["exec"]` | Universal — works with any driver. |
| `sqlcmd` | `["exec"]` | Consumer's runtime has to have `sqlcmd` on PATH; deckbake doesn't check that. |
| `asciinema` | `["exec", "interactive-shell"]` | The interactive-shell capability is what makes the cross-driver story honest. |
| `playwright-bdd` | `["compose-overrides"]` | Recipe writes a compose service definition (`.deckbake/playwright-bdd.compose.yaml`) at `configResolved`; driver-compose auto-discovers it at `buildStart`. Compose-only by design; heavy browser stacks belong in containers. `compose-overrides` transitively implies `exec` (every driver providing the former provides the latter). |

The playwright-bdd capability declaration is honest as of Phase 10.
Earlier drafts of this doc (pre-Phase-10) listed `["exec"]` provisionally,
which understated the recipe's coupling. With Phase 10's locked design,
the recipe genuinely depends on a compose-shaped driver to load its
override file — `compose-overrides` names that dependency. A future
driver that auto-loads recipe-supplied compose overrides could provide
the same capability and the recipe would drop in transparently.

### Specifying-by-driver-name (rejected — only capabilities)

Earlier drafts of this doc and UX.md had recipes declaring
`requires: { driver: "compose" }` as an escape hatch. That has been
dropped. Recipes name the capabilities they need, not the drivers
they want. A future `driver-devcontainer` that publishes the same
capabilities should drop in without any recipe rejecting it.

If a recipe genuinely cannot run against any conceivable local
driver (e.g. it needs Docker-specific functionality that has no
analogue), that's a sign the requirement is a missing capability
name, not a driver name.

## Shared state across recipes

Three plausible approaches; we pick the simplest.

### Approach A (current): services hold the state

Recipes don't share through deckbake. They share through the services
they all consume. The compose driver's mssql container holds the DB
state; the recorder container's `/workspace` holds the Mpleo git
checkout. Recipes mutate these via their normal operation; later
recipes see the mutations.

`ctx.state` (the free-form `Map<string, unknown>` from CLAUDE.md)
remains a back-channel for plugin coordination — e.g. a recipe
recording the tenant it just authored against, so the next recipe's
SQL can know which DB to query. It is **not** for storing artefact
pipeline state; that's the services' job.

**Pro:** zero new contract surface. Already how mpleo works.
**Con:** state is implicit. To replay slide 9 alone, you must run
slides 2–8 first. No way to "fast-forward."

### Approach B: explicit checkpoints

Each recipe declares the state it produces; the runtime snapshots
between recipes. Replaying slide 9 restores the snapshot from after
slide 8.

For docker, this means committing container state to images between
recipes. For local, it means filesystem snapshots. Lots of machinery,
significant per-driver work.

**Pro:** incremental rebuild is possible.
**Con:** large engineering investment for a feature no one is asking
for yet.

### Approach C: pure replay, no state

Every `deckbake build` re-runs every recipe from scratch. No
incremental rebuild. The shared stack still exists during the run, but
between runs everything is rebuilt.

**Pro:** simplest. Reproducible-by-construction.
**Con:** slow. mpleo's full deck takes minutes; this is the current
pain.

### Pick: A now, B later

Start with A — it's literally what already works in mpleo and the
plugin contract already supports it. The mental model from B (the
Docker analogy below) tells us *how* to add caching when the time
comes, without committing now.

## The Docker analogy (mental model only)

Think of each recipe as a Docker build step:

```
FROM <previous-recipe-output-as-state>
RUN <this-recipe's record()>
                                    --> produces an artefact (cached)
```

What this buys us conceptually:

- **A recipe has an input fingerprint.** Its frontmatter (tape
  filename + content, recipe options, `via:` target) + the input
  fingerprints of all preceding recipes = a content hash. Same hash =
  same output. This is how Docker decides to reuse a layer.
- **Recipes are ordered, mostly linearly.** Deck order = dependency
  order, by convention. If we ever support explicit `depends_on:` it
  unlocks parallelism for independent recipes (Docker BuildKit's
  trick).
- **Artefacts are layer outputs.** They live in `public/deckbake/`
  but a future cache could index them by input hash, restoring instead
  of regenerating.
- **Failure modes are clean.** A failed recipe doesn't poison later
  recipes' caches; we just re-run from the failure forward.

What this does **not** mean:

- We are not building a generic build system. No `deckbake.lock`, no
  cross-deck artefact sharing, no DAG language.
- We are not adopting Docker's *implementation* — just the mental
  model. The runtime stays "iterate slides in order, call `record()`
  on each."
- We do not adopt notebook semantics: there's no kernel concept, no
  reactive rerun, no in-place mutation of artefacts.

The analogy gives us a north star for future caching work without
committing us to build it now.

## What this means for the plugin contract

**Nothing changes in the type contract.** The existing hooks cover
the layered model:

| Hook            | When fires              | Driver does                | Recipe does           |
|-----------------|-------------------------|----------------------------|------------------------|
| `configResolved`| once, after config load | validate plugin options    | validate plugin options |
| `buildStart`    | once, start of build    | bring up shared infra      | rarely used            |
| `recipeStart`   | before each recipe      | per-recipe setup (rare)    | rarely used            |
| `record`        | for each recipe         | (not implemented)          | the actual recording   |
| `recipeEnd`     | after each recipe       | per-recipe teardown (rare) | rarely used            |
| `buildEnd`      | once, end of build      | tear down shared infra     | summary / cleanup      |

What does change is **documentation** — CLAUDE.md should say:

- Drivers own lifecycle; recipes own artefact production.
- Recipes execute in deck order, serialised, against shared
  driver-owned infrastructure.
- Cross-recipe state lives in the driver's services (DB rows,
  container fs, etc.), not in deckbake.
- `ctx.state` is for plugin-internal coordination, not pipeline state.
- The Docker analogy holds for *how to think about caching* if/when
  we add it; not as a current implementation requirement.

## Where the mpleo-demos goal deck lands

The migrated mpleo project, under this model:

- **One driver, one stack.** `compose()` driver in
  `deckbake.config.ts`. `buildStart` runs `docker compose up -d`,
  `buildEnd` runs `docker compose down -v`.
- **Three recipes**, all consuming compose services via
  `via: 'compose:<service>'`.
- **No explicit state plumbing.** Slides 2→9 mutate the mssql
  database via the services they consume. Deckbake doesn't see or
  manage this state.
- **Sequential execution in deck order.** No parallelism, no caching
  in v1.
- **Re-running the deck reruns everything.** Slow but reproducible.
  Future caching work would change this.

This is a direct migration with no new abstractions. The win over the
current mpleo runner is: fewer files (no bespoke runner/, no PS
scripts), declarative config, plugin contract that lets the recipes be
published as packages independently.

## Open questions (defer)

1. **Caching by input fingerprint.** When? Probably after the first
   complaint about full-rebuild times. Implementation: hash recipe
   frontmatter + tape file content + prior recipe output hashes;
   key `public/deckbake/<artefact>` by that hash; symlink/copy on
   cache hit.
2. **Parallel recipes.** Probably never via explicit `depends_on:`.
   If we ever do it, the trigger is multi-deck builds where decks are
   independent — that's easy parallelism (run decks in parallel,
   serialise recipes within).
3. **Watch mode.** CLAUDE.md already says "probably not." Recordings
   are slow; reactive rebuild would mislead. Confirmed: not in scope.
4. **Per-recipe ephemeral environments.** The compose driver's
   stay-alive model is the default. If a recipe wants isolation, it
   spawns `docker run --rm` inside `record()` against the local host
   service. No `driver-oneshot` needed.
5. **Snapshot/restore for fast slide replay.** Approach B above.
   Deferred until someone asks.

## Out of scope

- Reactive notebook semantics.
- DAG languages (`depends_on:`, `outputs:`, etc.).
- Distributed builds, remote caching, BuildKit-style features.
- Deck composition (one deck importing recipes from another).
