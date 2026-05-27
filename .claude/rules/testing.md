---
paths:
  - "**/*.{ts,tsx}"
---

# TDD discipline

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
