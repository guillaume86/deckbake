---
paths:
  - "**/*.{ts,tsx}"
---

# TypeScript conventions

- **Strict mode** non-negotiable. `noUncheckedIndexedAccess` catches the
  common `arr[0]` → `T | undefined` footgun.
- **ESM imports** use explicit `.js` extensions in source
  (`import { x } from './foo.js'`). TS resolves them; Node executes them.
- **No `any`**, no `as unknown as T`. Parse at boundaries with Valibot.
- **Public API**: `packages/<pkg>/src/index.ts` re-exports what's public.
  Anything not re-exported is internal — refactor freely.
- **Internal modules**: live under `src/internal/` or simply unexported.
