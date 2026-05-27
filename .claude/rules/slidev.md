---
paths:
  - "**/*.vue"
  - "packages/recipe-*/**"
---

# Slidev-side conventions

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

For UI-adjacent changes (the Vue player components), test in a real
Slidev build before claiming success. Type checks and unit tests verify
correctness; they don't verify the slide actually renders.
