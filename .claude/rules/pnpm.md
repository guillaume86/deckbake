# pnpm conventions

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
