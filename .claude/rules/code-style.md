---
paths:
  - "**/*.{ts,tsx,vue}"
---

# Code style

- Default to **no comments**. Add one only when the WHY is non-obvious:
  a workaround, an invariant not visible from types, a constraint the
  reader can't infer from the code.
- Don't explain WHAT the code does — identifiers and types do that.
- Don't reference issues, tasks, or callers in comments — those belong
  in the PR description and rot in code.
- No multi-paragraph docstrings on public APIs unless they document a
  counter-intuitive contract.
