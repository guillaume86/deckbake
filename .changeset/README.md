# Changesets

This folder holds [Changesets](https://github.com/changesets/changesets).
Every PR with a user-facing change should add one:

```sh
pnpm changeset
```

Pick the affected packages and a bump (patch / minor / major), then commit the
generated markdown file. On merge to `main`, the release workflow opens (or
updates) a **Version Packages** PR that consumes the accumulated changesets and
bumps versions. Merging that PR publishes the changed packages to npm.

See [.claude/rules/releases.md](../.claude/rules/releases.md) for the full flow.
