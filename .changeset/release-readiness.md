---
"@deckbake/core": minor
"@deckbake/driver-compose": minor
"@deckbake/driver-local": minor
"@deckbake/cast-recorder": minor
"@deckbake/recipe-asciinema": minor
"@deckbake/recipe-node-script": minor
"@deckbake/recipe-playwright-bdd": minor
"@deckbake/recipe-sqlcmd": minor
"deckbake": minor
"create-deckbake": minor
---

Release-readiness pass.

- **driver-compose**: declare `compose-overrides` in `package.json`
  `deckbake.provides` so it matches the in-code capabilities. This fixes
  `deckbake add @deckbake/recipe-playwright-bdd` not knowing it also needs
  driver-compose. A regression test now asserts the two declarations stay in
  sync.
- **driver-compose**: surface a warning when `docker compose down` fails at
  teardown instead of failing silently behind a green exit code.
- **deckbake** (`remove`): no longer leaves orphaned blank lines in
  `deckbake.config.ts` when stripping an added plugin's config block.
- **core**: build the `BuildSummary` once instead of twice in `runBuild`.
- Added repository / homepage / bugs metadata and (for scoped packages)
  `publishConfig.access: public` across all published packages; added a root
  `LICENSE`.
- Documentation corrected to match the code (artefact path is
  `/deckbake/<name>`, the local service is `local:host`, accurate
  `<AsciinemaCast>` props).
