# Development rules for deckbake

These conventions apply across the workspace. Each tooling choice has a
stated reason; swap only by discussion in a PR.

## Tooling stack

Versions current as of May 2026. Bump as upstream LTS / stable lines move;
don't lag on a major behind unless you have a stated reason.

- **Runtime**: Node ≥22 LTS, ESM-only (`"type": "module"` everywhere).
  Node 20 is EOL since March 2026; pnpm 11 requires Node 22+.
- **Package manager**: pnpm 11 (pinned via `packageManager` in root
  package.json, picked up by corepack). Use `pnpm` exclusively — no
  npm/yarn lockfiles. Note: pnpm 11 defaults `minimumReleaseAge` to
  1440 minutes, so freshly published packages are not resolvable until
  ~1 day old (supply-chain hardening).
- **TypeScript**: 6.0 (stable since March 2026). Strict mode plus
  `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`,
  `verbatimModuleSyntax`. TS 7.0 (Go-native port, ~10× faster) is in
  beta — evaluate but don't depend on it for shipping until stable.
- **Lint + format**: [Biome](https://biomejs.dev) ≥2.4. One tool
  replaces ESLint + Prettier; config in `biome.json` at the repo root.
  v2.4 added embedded CSS/GraphQL formatting inside JS/TS.
- **Test runner**: [Vitest](https://vitest.dev) ≥4.1. One framework
  for unit + integration tests, ESM-native, fast. v5 is in beta and
  requires Vite 6.4 — stay on v4 until v5 ships stable.
- **Schema validation**: [Valibot](https://valibot.dev) ≥1.3 for
  runtime validation of plugin options and recipe frontmatter.
  Hand-rolled type guards are fine for trivial shapes; reach for
  Valibot when checks exceed ~5 lines.
- **Versioning + changelog**: [Changesets](https://github.com/changesets/changesets)
  (`@changesets/cli` ≥2.31). Every user-facing change includes a
  changeset file in the same PR.
- **Bundling**: don't bundle. Publish raw `tsc` output. Slidev addons
  publish `.vue` + `.ts` directly — Slidev compiles them at deck-build
  time.
- **Git hooks**: [simple-git-hooks](https://github.com/toplenboren/simple-git-hooks)
  (lighter than husky). Pre-commit runs typecheck + lint + test.

## TDD discipline

Write tests first when:
- adding a new plugin lifecycle hook or contract field
- fixing a bug (red → green → refactor)
- introducing a new public API on `@deckbake/core`
- adding non-trivial parsing or validation logic

Skip the test-first dance for:
- pure refactors that don't change observable behaviour
- internal helpers without a public surface
- file-system or shell glue with no decision logic

Test layout: tests live next to source as `foo.test.ts` colocated with
`foo.ts`. Integration tests that exercise multiple packages live in
`packages/core/test/integration/`. Vitest discovers `**/*.test.ts`.

## Conventional commits

Format: `<type>(<scope>): <subject>`

- **types**: `feat`, `fix`, `refactor`, `test`, `docs`, `chore`,
  `build`, `ci`, `perf`
- **scopes**: package names without `@deckbake/` (`core`, `driver-compose`,
  `recipe-asciinema`, ...). Use `repo` for cross-cutting changes.
- **subject**: imperative, lowercase, no trailing period. Under 70 chars.
- **breaking changes**: include `BREAKING CHANGE: <details>` in the body
  — Changesets surfaces this in the changelog.

Examples:

```
feat(core): add buildEnd hook to plugin contract
fix(driver-compose): tear down on SIGINT, not only on natural exit
refactor(recipe-asciinema): extract tape resolver into its own module
docs(repo): document via:<driver>:<service> resolution
```

Squash-merging is canonical; the squash subject is the conventional commit.

## Branching + PRs

- Short-lived feature branches off `main`. Name: `<type>/<short-desc>`
  (e.g. `feat/buildend-hook`, `fix/compose-teardown`).
- No long-running `develop` branch.
- PRs squash-merge into `main`.
- Every PR with a user-facing change includes a changeset
  (`pnpm changeset`).

## Quality gates

Before commit (enforced by pre-commit hook):

1. `pnpm typecheck` — `tsc -b` across all packages via project refs
2. `pnpm lint` — `biome check .`
3. `pnpm test` — `vitest run`

Before merge (CI):

- All of the above, plus
- `pnpm build` (per-package compile via project references)
- Example-deck integration smoke (added when the first deck exists)

Never `--no-verify`. If a hook is wrong, fix the hook or the underlying
issue.

## CI parity

Public GitHub Actions workflows run on every PR — but every gate must be
runnable end-to-end **locally**. `pnpm typecheck && pnpm lint && pnpm test`
is the minimum; phase-specific E2E (e.g. building an example deck) is
additive but must also work locally.

When a CI job needs Linux (Phase 2+ for `driver-compose`; anything that
shells out to `asciinema-automation` or other unixy tools), use Docker
locally to reproduce — don't add a "CI-only" code path. If a check can't
run locally, it doesn't go in the gate.

### Compose-driver e2e

Phase 1's `verify.sh` path wraps the whole Node process in Docker (so
`asciinema-automation` runs on Linux). The compose-driver path
(`pnpm test:e2e:compose`) runs Node on the **host** and containerises
only the recorder service. On Windows this means it works from
PowerShell without Git Bash — no bash wrapper, no cygpath. Docker
Desktop must be running and `docker compose version` must report v2+
(v1 `docker-compose` is EOL since June 2023 and unsupported).

## Asciinema on Windows

`@deckbake/recipe-asciinema` shells out to `asciinema-automation`, which
uses `pexpect` (Unix-only — needs real PTYs via `fcntl`/`termios`). The
asciinema CLI itself does not support native Windows either (upstream
README: "Windows is currently not supported"). Git Bash is **not**
sufficient — it's a Cygwin/MSYS layer, not a real PTY.

For Windows contributors:
- `deckbake build --dry-run` (the authoring loop) works natively;
  no asciinema needed.
- The default `deckbake build` (recipes actually run) requires
  **Docker** (a Linux container) or **WSL2**. Docker is the canonical
  answer because it matches the Phase 2 `driver-compose` deployment
  target. WSL2 works as a faster iteration loop if you're doing
  recipe-plugin development.
- `@deckbake/driver-local` itself is portable: it spawns binaries via
  `child_process.spawn` with `shell: false` and doesn't touch bash.

## pnpm conventions

- **Workspace deps** always use `"workspace:*"`. Never `file:` or `link:`.
  Changesets rewrites these to real versions at publish.
- **Add deps** with `--filter` so they land in the right package:
  ```sh
  pnpm add --filter @deckbake/core js-yaml
  pnpm add --filter @deckbake/recipe-asciinema -D vitest
  ```
- **Root-only deps** (biome, vitest, typescript, changesets) install with
  `-w`. Use sparingly.
- **Run scripts**: `pnpm -r <script>` for all packages, `pnpm --filter
  <pkg> <script>` for one. Prefer `pnpm exec foo` over `npx foo`.
- **Lockfile** is committed. Never edit by hand.

## TypeScript conventions

- **Strict mode** non-negotiable. `noUncheckedIndexedAccess` catches the
  common `arr[0]` → `T | undefined` footgun.
- **ESM imports** use explicit `.js` extensions in source
  (`import { x } from './foo.js'`). TS resolves them; Node executes them.
- **No `any`**, no `as unknown as T`. Parse at boundaries with Valibot.
- **Public API**: `packages/<pkg>/src/index.ts` re-exports what's public.
  Anything not re-exported is internal — refactor freely.
- **Internal modules**: live under `src/internal/` or simply unexported.

## Slidev-side conventions

Recipe plugins are Slidev addons. Their `package.json` must include:

```json
{
  "keywords": ["slidev", "slidev-addon", "deckbake-plugin"],
  "slidev": { "slidevVersion": "^0.49.0" }
}
```

Vue components live in `components/` at the package root (Slidev's
auto-discovery convention). Do not transpile them; Slidev compiles
`.vue` and `.ts` at deck-build time. Publish raw sources alongside
compiled `dist/` output (`files: ["dist", "components"]`).

## Code style

- Default to **no comments**. Add one only when the WHY is non-obvious:
  a workaround, an invariant not visible from types, a constraint the
  reader can't infer from the code.
- Don't explain WHAT the code does — identifiers and types do that.
- Don't reference issues, tasks, or callers in comments — those belong
  in the PR description and rot in code.
- No multi-paragraph docstrings on public APIs unless they document a
  counter-intuitive contract.

## Releases

- Changesets accumulate in `.changeset/`. On merge to `main`, the
  release action opens a "Version Packages" PR that bumps versions and
  consumes changesets.
- Merging the Version Packages PR triggers
  `pnpm publish -r --access public`.
- Pre-1.0: the contract may break. Document breakages in
  `BREAKING CHANGE:` commit bodies so the changelog surfaces them.

## When in doubt

- Open question on the plugin contract → see `CLAUDE.md` ("Open questions
  to resolve in code").
- Real-world requirement check → see the canonical consumer at
  `../mpleo-demos` (and `CLAUDE.md` "Non-goals & scope boundaries").
- Design changes to `packages/core/src/types.ts` → update
  `packages/core/src/__pressure_test__/example.ts` to keep it honest.
