# Releases

- Changesets accumulate in `.changeset/`. On merge to `main`, the
  release action opens a "Version Packages" PR that bumps versions and
  consumes changesets.
- Merging the Version Packages PR triggers
  `pnpm publish -r --access public`.
- Pre-1.0: the contract may break. Document breakages in
  `BREAKING CHANGE:` commit bodies so the changelog surfaces them.
