import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createLogger,
  createPipelineContext,
  createServiceRegistry,
  type Deck,
  type ExecResult,
  type Recipe,
} from '@deckbake/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sqlcmd } from './index.js';

type ExecMock = (cmd: readonly string[], opts?: unknown) => Promise<ExecResult>;

let workDir = '';

beforeEach(async () => {
  workDir = await mkdtemp(join(tmpdir(), 'deckbake-sqlcmd-'));
});

afterEach(async () => {
  await rm(workDir, { recursive: true, force: true });
});

function makeDeck(): Deck {
  return {
    name: 'test',
    path: join(workDir, 'slides.md'),
    dir: workDir,
    publicDir: 'slides/public',
    outDir: 'out',
    slides: [
      {
        index: 0,
        title: 'db state',
        hidden: false,
        recipe: { kind: 'sqlcmd', options: {} },
        frontmatter: {},
      },
    ],
    headmatter: {},
  };
}

function makeCtxWithMockExec(deck: Deck, stdout: string) {
  const services = createServiceRegistry();
  services.set('compose:mssql', {
    driver: 'compose',
    name: 'mssql',
    exec: vi.fn(async () => ({ stdout, stderr: '', exitCode: 0 })),
  });
  const baseCtx = createPipelineContext({
    deck,
    services,
    logger: createLogger(),
    runOptions: { execute: true, keepUp: false, failFast: false },
  });
  // Slide-scope: needed because resolveArtifact reads the slide title.
  // We import withSlide via the same module barrel.
  return baseCtx;
}

describe('recipe-sqlcmd / validate', () => {
  it('declares kind sqlcmd', () => {
    expect(sqlcmd({ via: 'compose:mssql' }).kind).toBe('sqlcmd');
  });

  it('requires exactly one of inline/file', () => {
    const plugin = sqlcmd({ via: 'compose:mssql' });
    const ctx = makeCtxWithMockExec(makeDeck(), '');
    const recipe: Recipe = { kind: 'sqlcmd', options: {} };
    expect(plugin.validate?.(recipe, ctx)).toEqual([
      'recipe.sqlcmd: exactly one of {inline, file} required',
    ]);
  });

  it('rejects when both inline and file set', () => {
    const plugin = sqlcmd({ via: 'compose:mssql' });
    const ctx = makeCtxWithMockExec(makeDeck(), '');
    const recipe: Recipe = {
      kind: 'sqlcmd',
      options: { inline: 'SELECT 1', file: 'q.sql' },
    };
    expect(plugin.validate?.(recipe, ctx)).toEqual([
      'recipe.sqlcmd: exactly one of {inline, file} required',
    ]);
  });

  it('flags a missing query file', () => {
    const plugin = sqlcmd({ via: 'compose:mssql' });
    const ctx = makeCtxWithMockExec(makeDeck(), '');
    const recipe: Recipe = {
      kind: 'sqlcmd',
      options: { file: 'nope.sql' },
    };
    const issues = plugin.validate?.(recipe, ctx) ?? [];
    expect(issues[0]).toMatch(/file not found/);
  });

  it('flags non-string expect entries', () => {
    const plugin = sqlcmd({ via: 'compose:mssql' });
    const ctx = makeCtxWithMockExec(makeDeck(), '');
    const recipe: Recipe = {
      kind: 'sqlcmd',
      options: { inline: 'SELECT 1', expect: ['ok', 5] },
    };
    const issues = plugin.validate?.(recipe, ctx) ?? [];
    expect(issues[0]).toMatch(/expect: every entry must be a string/);
  });
});

describe('recipe-sqlcmd / record', () => {
  it('parses sqlcmd output and writes JSON to the artifact path', async () => {
    // Slide title "db state" → slug "db-state" → fallback name "db-state.json".
    const deck = makeDeck();
    const stdout = [
      'name      | id',
      '--------- | ----',
      'master    | 1',
      '',
      '(1 rows affected)',
    ].join('\n');

    const plugin = sqlcmd({ via: 'compose:mssql' });

    const services = createServiceRegistry();
    const execMock = vi.fn<ExecMock>(async () => ({
      stdout,
      stderr: '',
      exitCode: 0,
    }));
    services.set('compose:mssql', {
      driver: 'compose',
      name: 'mssql',
      exec: execMock,
    });
    // We need a slide-scoped context (resolveArtifact reads title).
    // Use runtime's withSlide via importing it.
    const { withSlide } = await import('@deckbake/core');
    const slideCtx = withSlide(
      createPipelineContext({
        deck,
        services,
        logger: createLogger(),
        runOptions: { execute: true, keepUp: false, failFast: false },
      }),
      deck.slides[0]!,
    );

    const recipe: Recipe = {
      kind: 'sqlcmd',
      options: { inline: 'SELECT name, id FROM sys.databases' },
    };
    const result = await plugin.record!(slideCtx, recipe);

    expect(result.artifact).toMatch(
      /slides[/\\]public[/\\]deckbake[/\\]db-state\.json$/,
    );
    expect(execMock).toHaveBeenCalledTimes(1);
    const args = execMock.mock.calls[0]![0];
    expect(args[0]).toBe('bash');
    expect(args[1]).toBe('-c');
    expect(args[args.length - 1]).toBe('SELECT name, id FROM sys.databases');

    // Resolve the artifact path the same way the plugin does (relative to
    // cwd) so the test is portable across cwds.
    const { resolve } = await import('node:path');
    const absArtifact = resolve(process.cwd(), result.artifact);
    const written = JSON.parse(await readFile(absArtifact, 'utf8'));
    expect(written.columns).toEqual(['name', 'id']);
    expect(written.rows).toEqual([['master', '1']]);
    expect(written.query).toBe('SELECT name, id FROM sys.databases');
    expect(typeof written.ranAt).toBe('string');
    await rm(absArtifact, { force: true });
  });

  it('throws when an inline -- expect: substring is not in any row', async () => {
    const deck = makeDeck();
    const stdout = ['name', '-----', 'master', '(1 rows affected)'].join('\n');
    const services = createServiceRegistry();
    services.set('compose:mssql', {
      driver: 'compose',
      name: 'mssql',
      exec: async () => ({ stdout, stderr: '', exitCode: 0 }),
    });
    const { withSlide } = await import('@deckbake/core');
    const slideCtx = withSlide(
      createPipelineContext({
        deck,
        services,
        logger: createLogger(),
        runOptions: { execute: true, keepUp: false, failFast: false },
      }),
      deck.slides[0]!,
    );

    const plugin = sqlcmd({ via: 'compose:mssql' });
    const recipe: Recipe = {
      kind: 'sqlcmd',
      options: {
        inline: 'SELECT name FROM sys.databases\n-- expect: not-there',
      },
    };
    await expect(plugin.record!(slideCtx, recipe)).rejects.toThrow(
      /assertion\(s\) failed/,
    );
  });

  it('reads SQL from a file when `file:` is set', async () => {
    const deck = makeDeck();
    const recipesDir = join(workDir, 'recipes');
    const { mkdir } = await import('node:fs/promises');
    await mkdir(recipesDir, { recursive: true });
    await writeFile(
      join(recipesDir, 'q.sql'),
      'SELECT 1 AS one\n-- expect: 1\n',
    );

    const services = createServiceRegistry();
    services.set('compose:mssql', {
      driver: 'compose',
      name: 'mssql',
      exec: async () => ({
        stdout: 'one\n----\n1\n(1 rows affected)',
        stderr: '',
        exitCode: 0,
      }),
    });
    const { withSlide } = await import('@deckbake/core');
    const slideCtx = withSlide(
      createPipelineContext({
        deck,
        services,
        logger: createLogger(),
        runOptions: { execute: true, keepUp: false, failFast: false },
      }),
      deck.slides[0]!,
    );

    const plugin = sqlcmd({ via: 'compose:mssql' });
    const recipe: Recipe = { kind: 'sqlcmd', options: { file: 'q.sql' } };
    const result = await plugin.record!(slideCtx, recipe);

    const { resolve } = await import('node:path');
    const absArtifact = resolve(process.cwd(), result.artifact);
    const written = JSON.parse(await readFile(absArtifact, 'utf8'));
    expect(written.query).toBe('SELECT 1 AS one');
    expect(written.rows).toEqual([['1']]);
    await rm(absArtifact, { force: true });
  });
});
