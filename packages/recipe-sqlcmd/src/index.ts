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

import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import type { ArtifactDefaults, DeckbakePlugin } from '@deckbake/core';
import {
  assertExpects,
  parseSqlcmdOutput,
  splitSqlAndAssertions,
} from './parse.js';

export interface SqlcmdOptions {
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
      const inline = recipe.options['inline'];
      const file = recipe.options['file'];
      const hasInline = typeof inline === 'string' && inline.trim().length > 0;
      const hasFile = typeof file === 'string' && file.length > 0;
      if (hasInline === hasFile) {
        return ['recipe.sqlcmd: exactly one of {inline, file} required'];
      }
      const issues: string[] = [];
      if (hasFile) {
        const filePath = resolveQueryFile(
          ctx.deck.dir,
          queriesDir,
          file as string,
        );
        if (!existsSync(filePath)) {
          issues.push(`recipe.sqlcmd.file: file not found (${filePath})`);
        }
      }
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
      const raw = await loadQuerySource(ctx.deck.dir, queriesDir, recipe);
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

function resolveQueryFile(
  deckDir: string,
  queriesDir: string,
  file: string,
): string {
  if (isAbsolute(file)) return file;
  const base = isAbsolute(queriesDir) ? queriesDir : join(deckDir, queriesDir);
  return join(base, file);
}

async function loadQuerySource(
  deckDir: string,
  queriesDir: string,
  recipe: { options: Readonly<Record<string, unknown>> },
): Promise<string> {
  const inline = recipe.options['inline'];
  if (typeof inline === 'string') return inline;
  const file = recipe.options['file'] as string;
  const path = resolveQueryFile(deckDir, queriesDir, file);
  return readFile(path, 'utf8');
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
