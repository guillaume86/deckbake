// recipe-sqlcmd — SQL snapshot via sqlcmd, with the <SqlResult> player.
//
// Recipe shape:
//   recipe:
//     sqlcmd:
//       inline: |                  # OR `file:` (relative to queriesDir)
//         SELECT name FROM sys.databases ORDER BY name
//         -- expect: master
//       expect: ['Mpleo_X']        # optional; merged with inline `-- expect:`
//       artifact: dbs.json         # optional; default slugified slide title
//
// Runtime: exec's `sqlcmd` via the configured service handle (typically
// `compose:mssql`). Output is parsed into the JSON shape that
// SqlResult.vue reads:
//   { query, columns, rows, ranAt, durationMs }

import { readFile, writeFile } from 'node:fs/promises';
import {
  type ArtifactDefaults,
  type DeckbakePlugin,
  resolveRecipeSource,
  validateRecipeSource,
} from '@deckbake/core';
import {
  assertExpects,
  parseSqlcmdOutput,
  splitSqlAndAssertions,
} from './parse.js';

export interface SqlcmdOptions {
  // Service handle to dispatch sqlcmd against. Required (unlike asciinema /
  // node-script, which default to 'local:host') because there is no sensible
  // default SQL service — the target database is always application-specific,
  // e.g. 'compose:mssql'.
  readonly via: string;
  readonly queriesDir?: string;
  readonly server?: string;
  readonly user?: string;
  // Name of an env var inside the service container holding the password.
  // The plugin emits `-P "$<passwordEnv>"` inside a `bash -c` so the
  // shell expands it at exec time — the password never crosses the wire.
  readonly passwordEnv?: string;
  readonly database?: string;
  readonly sqlcmdPath?: string;
}

const ARTIFACT_DEFAULTS: ArtifactDefaults = {
  subdir: 'deckbake',
  ext: 'json',
};

export function sqlcmd(opts: SqlcmdOptions): DeckbakePlugin {
  const queriesDir = opts.queriesDir ?? 'recipes';
  const server = opts.server ?? 'localhost';
  const user = opts.user ?? 'sa';
  const passwordEnv = opts.passwordEnv ?? 'MSSQL_SA_PASSWORD';
  const database = opts.database;
  const sqlcmdPath = opts.sqlcmdPath ?? '/opt/mssql-tools18/bin/sqlcmd';

  return {
    name: 'recipe-sqlcmd',
    kind: 'sqlcmd',
    capabilities: { requires: ['exec'] },
    validate(recipe, ctx) {
      const issues = validateRecipeSource(
        recipe,
        sourceSpec(ctx.deck.dir, queriesDir),
      );
      const expect = recipe.options['expect'];
      if (expect !== undefined) {
        if (!Array.isArray(expect)) {
          issues.push('recipe.sqlcmd.expect: expected an array of strings');
        } else if (expect.some((e) => typeof e !== 'string')) {
          issues.push('recipe.sqlcmd.expect: every entry must be a string');
        }
      }
      return issues;
    },
    async record(ctx, recipe) {
      const start = Date.now();
      const raw = await loadQuerySource(
        recipe,
        sourceSpec(ctx.deck.dir, queriesDir),
      );
      const split = splitSqlAndAssertions(raw);
      const expects = [
        ...split.expects,
        ...((recipe.options['expect'] as string[] | undefined) ?? []),
      ];
      if (!split.query) {
        throw new Error(
          'recipe.sqlcmd: no SQL after stripping -- expect: lines',
        );
      }

      const artifact = ctx.resolveArtifact(recipe, ARTIFACT_DEFAULTS);
      await ctx.mkdirArtifactParent(artifact);

      const script = buildSqlcmdScript({
        sqlcmdPath,
        server,
        user,
        passwordEnv,
        database,
      });
      // The query travels as a positional arg ($1) so we don't have to
      // escape quotes/backticks into the shell. `sqlcmd-wrapper` is the
      // $0 label — visible in `ps`, ignored by sqlcmd.
      const result = await ctx.exec(
        ['bash', '-c', script, 'sqlcmd-wrapper', split.query],
        { via: opts.via },
      );

      const parsed = parseSqlcmdOutput(result.stdout);
      assertExpects(parsed.rows, expects);

      const payload = {
        query: split.query,
        columns: parsed.columns,
        rows: parsed.rows,
        ranAt: new Date().toISOString(),
        durationMs: Date.now() - start,
      };
      const json = JSON.stringify(payload, null, 2);
      await writeFile(artifact, json, 'utf8');

      return {
        artifact,
        bytes: Buffer.byteLength(json, 'utf8'),
        durationMs: Date.now() - start,
      };
    },
  };
}

export default sqlcmd;

function sourceSpec(deckDir: string, queriesDir: string) {
  return {
    kind: 'sqlcmd',
    inlineKeys: ['inline'],
    fileKeys: ['file'],
    deckDir,
    baseDir: queriesDir,
  } as const;
}

async function loadQuerySource(
  recipe: { options: Readonly<Record<string, unknown>> },
  spec: ReturnType<typeof sourceSpec>,
): Promise<string> {
  const src = resolveRecipeSource(recipe, spec);
  if (src.mode === 'inline') return src.inline;
  return readFile(src.filePath, 'utf8');
}

interface ScriptArgs {
  readonly sqlcmdPath: string;
  readonly server: string;
  readonly user: string;
  readonly passwordEnv: string;
  readonly database: string | undefined;
}

function buildSqlcmdScript(a: ScriptArgs): string {
  const dbFlag = a.database ? ` -d ${shellQuote(a.database)}` : '';
  return (
    `${a.sqlcmdPath}` +
    ` -S ${shellQuote(a.server)}` +
    ` -U ${shellQuote(a.user)}` +
    ` -P "$${a.passwordEnv}"` +
    `${dbFlag}` +
    ` -C -s "|" -W` +
    ` -Q "$1"`
  );
}

function shellQuote(value: string): string {
  // Plugin-controlled values from factory options; not user input. Wrap
  // in single quotes and escape any embedded single quote.
  return `'${value.replace(/'/g, `'\\''`)}'`;
}
