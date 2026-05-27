# Tooling stack

These conventions apply across the workspace. Each tooling choice has a
stated reason; swap only by discussion in a PR.

Versions current as of May 2026. Bump as upstream LTS / stable lines move;
don't lag a major behind unless you have a stated reason.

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
