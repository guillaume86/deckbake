# Releases

Changesets is the release system. CI and a local release run the **same**
root scripts (`pnpm version`, `pnpm release`), so releasing never depends on CI
being available — if Actions is down, run the same commands by hand.

## Automated (CI)

- Changesets accumulate in `.changeset/`. On push to `main`, the release
  workflow (`.github/workflows/release.yml`, via `changesets/action`) opens a
  "Version Packages" PR that runs `pnpm version` (`changeset version`) to bump
  versions and consume the changesets.
- Merging that PR triggers `pnpm release` (`pnpm build && changeset publish`),
  publishing the changed packages to npm (`publishConfig.access: public`) and
  tagging the release.
- Requires the `NPM_TOKEN` repo secret (an npm **Automation** token) and the
  repo setting "Allow GitHub Actions to create and approve pull requests".

## Local (same scripts — fallback when CI is unavailable)

1. `pnpm changeset` — record a changeset (pick packages + bump level).
2. `pnpm version` — bump versions + write changelogs (consumes changesets).
3. Commit the version bump.
4. `npm config set //registry.npmjs.org/:_authToken <TOKEN>` — an npm Automation
   token (writes user-level `~/.npmrc`, never the repo).
5. `pnpm release` — `pnpm build && changeset publish`; then `git push --follow-tags`.

## Conventions

- Pre-1.0: the contract may break. Document breakages in `BREAKING CHANGE:`
  commit bodies so Changesets surfaces them in the changelog.
- Every user-facing change ships a changeset in the same PR (`pnpm changeset`).
