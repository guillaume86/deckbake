// Multi-recipe e2e: drives the CLI binary against the multi-recipe
// example with `--config deckbake.compose.config.ts`. Exercises all
// three recipe kinds (asciinema, sqlcmd, playwright-bdd) against a full
// compose stack (mssql + nginx + recorder + playwright).
//
// Gated by DECKBAKE_E2E=1 (set by `pnpm test:e2e:multi`). Requires
// Docker Desktop / docker engine with compose v2. Slow: mssql startup +
// playwright browser launch is several minutes.

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..', '..', '..', '..');
const EXAMPLE_DIR = join(REPO_ROOT, 'examples', 'multi-recipe');
const CLI_PATH = join(REPO_ROOT, 'packages', 'deckbake', 'dist', 'cli.js');
const COMPOSE_FILE = join(EXAMPLE_DIR, 'compose.yaml');
const PROJECT = 'deckbake-multi-recipe';

const CAST_PATH = join(
  EXAMPLE_DIR,
  'slides',
  'public',
  'deckbake',
  'hello.cast',
);
const SQL_PATH = join(
  EXAMPLE_DIR,
  'slides',
  'public',
  'deckbake',
  'db-state.json',
);
const WEBM_PATH = join(
  EXAMPLE_DIR,
  'slides',
  'public',
  'deckbake',
  'landing-page.webm',
);

const isEnabled = process.env['DECKBAKE_E2E'] === '1';

function dockerComposeDown(): void {
  spawnSync(
    'docker',
    ['compose', '-p', PROJECT, '-f', COMPOSE_FILE, 'down', '-v'],
    { encoding: 'utf8', timeout: 120_000 },
  );
}

function dockerComposePs(): string {
  const r = spawnSync(
    'docker',
    ['compose', '-p', PROJECT, '-f', COMPOSE_FILE, 'ps', '-q'],
    { encoding: 'utf8', timeout: 30_000 },
  );
  return (r.stdout ?? '').trim();
}

function runDeckbake(args: string[], env: Record<string, string> = {}) {
  return spawnSync(
    process.execPath,
    [CLI_PATH, 'build', '--config', 'deckbake.compose.config.ts', ...args],
    {
      cwd: EXAMPLE_DIR,
      encoding: 'utf8',
      timeout: 25 * 60_000,
      env: { ...process.env, ...env },
    },
  );
}

describe.skipIf(!isEnabled)('multi-recipe compose-driver e2e', () => {
  beforeAll(() => {
    dockerComposeDown();
  });

  afterAll(() => {
    dockerComposeDown();
  });

  it('produces a cast, a sql snapshot, and a webm in one build', {
    timeout: 25 * 60_000,
  }, () => {
    // Clean prior artifacts so size>0 assertions are meaningful.
    for (const p of [CAST_PATH, SQL_PATH, WEBM_PATH]) {
      rmSync(p, { force: true });
    }

    const result = runDeckbake(['--execute'], { DECKBAKE_BUILD: '1' });
    const trace = `stdout:\n${result.stdout}\n\nstderr:\n${result.stderr}`;
    expect(result.status, trace).toBe(0);

    // Asciinema cast.
    expect(existsSync(CAST_PATH), `cast missing — ${trace}`).toBe(true);
    const castHeader = readFileSync(CAST_PATH, 'utf8').split('\n')[0] ?? '';
    const cast = JSON.parse(castHeader) as { version: number };
    expect(cast.version).toBe(2);

    // SQL snapshot — verify shape + the `-- expect: master` assertion
    // matched (otherwise the recipe would have failed, exit !== 0).
    expect(existsSync(SQL_PATH), `sql missing — ${trace}`).toBe(true);
    const sql = JSON.parse(readFileSync(SQL_PATH, 'utf8')) as {
      query: string;
      columns: string[];
      rows: string[][];
      ranAt: string;
    };
    expect(sql.query).toMatch(/SELECT name FROM sys\.databases/);
    expect(sql.columns).toEqual(['name']);
    expect(sql.rows.flat()).toContain('master');
    expect(typeof sql.ranAt).toBe('string');

    // Browser recording.
    expect(existsSync(WEBM_PATH), `webm missing — ${trace}`).toBe(true);
    expect(statSync(WEBM_PATH).size).toBeGreaterThan(0);

    expect(dockerComposePs(), 'compose should be torn down after build').toBe(
      '',
    );
  });
});
