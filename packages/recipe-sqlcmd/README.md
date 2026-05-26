# @deckbake/recipe-sqlcmd

Snapshot a SQL Server query via `sqlcmd` and embed the result in
[Slidev](https://sli.dev) as a styled table via the `<SqlResult>`
component.

The snapshot is just JSON (`{ query, columns, rows, ranAt, durationMs }`),
so the deck doesn't need a live database connection at present-time — the
rebuild happens at `deckbake build` time, when whatever shape your data
has today is what shows on the slide tomorrow.

## Install

```sh
pnpm add @deckbake/recipe-sqlcmd
```

## Wire it up

`slides.md` headmatter:

```yaml
---
addons:
  - '@deckbake/recipe-sqlcmd'
---
```

`deckbake.config.ts`:

```ts
import { defineConfig } from 'deckbake'
import compose from '@deckbake/driver-compose'
import sqlcmd from '@deckbake/recipe-sqlcmd'

export default defineConfig({
  plugins: [
    compose({ file: 'compose.yaml', services: ['mssql'] }),
    sqlcmd({ via: 'compose:mssql' }),
  ],
})
```

This recipe needs `sqlcmd` reachable through a service — typically the
mssql container itself, via [`@deckbake/driver-compose`](../driver-compose/).
There is no host-side fallback.

## Per-slide recipe

```yaml
---
recipe:
  sqlcmd:
    inline: |
      SELECT name FROM sys.databases ORDER BY name
      -- expect: master
    expect: ['Mpleo_X']      # optional; merged with inline `-- expect:`
    artifact: dbs.json       # optional
---

<SqlResult src="/deckbake/dbs.json" />
```

Or load from a file:

```yaml
recipe:
  sqlcmd:
    file: dbs.sql
```

## Assertions

`-- expect:` lines inside the SQL (and the `expect:` array on the recipe)
are checked against the parsed result set. A missing expected value fails
the recipe — so your slides can't silently lose the row they're meant to
demonstrate.

## Password handling

`passwordEnv` names an env var **inside the service container** that holds
the SA password. The plugin emits `-P "$<passwordEnv>"` inside a
`bash -c`, so the password never crosses the deckbake → docker wire.

## Options

| Option        | Default                              | Notes |
|---------------|--------------------------------------|-------|
| `via`         | _(required)_                         | service handle, typically `compose:mssql` |
| `queriesDir`  | `recipes`                            | host-relative dir resolved for `file:` |
| `server`      | `localhost`                          | passed to `sqlcmd -S` |
| `user`        | `sa`                                 | passed to `sqlcmd -U` |
| `passwordEnv` | `MSSQL_SA_PASSWORD`                  | env var name inside the container |
| `database`    | _(unset)_                            | optional `sqlcmd -d` |
| `sqlcmdPath`  | `/opt/mssql-tools18/bin/sqlcmd`      | path inside the container |
