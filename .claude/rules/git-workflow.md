# Git workflow: commits, branching, PRs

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
