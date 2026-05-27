# Verification: quality gates, CI parity, e2e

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

## Compose-driver e2e

Phase 1's `verify.sh` path wraps the whole Node process in Docker (so
`asciinema-automation` runs on Linux). The compose-driver path
(`pnpm test:e2e:compose`) runs Node on the **host** and containerises
only the recorder service. On Windows this means it works from
PowerShell without Git Bash — no bash wrapper, no cygpath. Docker
Desktop must be running and `docker compose version` must report v2+
(v1 `docker-compose` is EOL since June 2023 and unsupported).

Run the gated e2e locally as part of wrap-up; it's part of the checklist,
not optional.
