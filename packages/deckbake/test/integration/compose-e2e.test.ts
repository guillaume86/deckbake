// Compose-driver e2e: drives the CLI binary against the walking-skeleton
// example with `--config deckbake.compose.config.ts`. Unlike e2e.test.ts
// (which wraps the whole Node process in Docker via verify.sh), this path
// runs Node on the host and containerises only the recorder service.
//
// Gated by DECKBAKE_E2E=1 (set by `pnpm test:e2e:compose`). Requires
// Docker Desktop / docker engine with compose v2.

import { spawnSync } from 'node:child_process';
import { readFileSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..', '..', '..', '..');
const EXAMPLE_DIR = join(REPO_ROOT, 'examples', 'walking-skeleton');
const CLI_PATH = join(REPO_ROOT, 'packages', 'deckbake', 'dist', 'cli.js');
const COMPOSE_FILE = join(EXAMPLE_DIR, 'compose.yaml');
const CAST_PATH = join(EXAMPLE_DIR, 'slides', 'public', 'casts', 'hello.cast');
const PROJECT = 'deckbake-walking-skeleton';

const isEnabled = process.env['DECKBAKE_E2E'] === '1';

function dockerComposeDown(): void {
  spawnSync(
    'docker',
    ['compose', '-p', PROJECT, '-f', COMPOSE_FILE, 'down', '-v'],
    { encoding: 'utf8', timeout: 60_000 },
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
      timeout: 5 * 60_000,
      env: { ...process.env, ...env },
    },
  );
}

describe.skipIf(!isEnabled)('walking-skeleton compose-driver e2e', () => {
  beforeAll(() => {
    dockerComposeDown();
  });

  afterAll(() => {
    dockerComposeDown();
  });

  it('records a valid asciicast under compose', { timeout: 5 * 60_000 }, () => {
    rmSync(CAST_PATH, { force: true });

    const result = runDeckbake(['--execute'], { DECKBAKE_BUILD: '1' });
    const trace = `stdout:\n${result.stdout}\n\nstderr:\n${result.stderr}`;

    expect(result.status, trace).toBe(0);
    expect(
      () => statSync(CAST_PATH),
      `cast file missing — ${trace}`,
    ).not.toThrow();
    const stat = statSync(CAST_PATH);
    expect(stat.size).toBeGreaterThan(0);

    const header = readFileSync(CAST_PATH, 'utf8').split('\n')[0] ?? '';
    const parsed = JSON.parse(header) as { version: number; width: number };
    expect(parsed.version).toBe(2);
    expect(parsed.width).toBe(100);
    expect(dockerComposePs(), 'compose should be torn down after build').toBe(
      '',
    );
  });

  it('--keep-up leaves containers running', { timeout: 5 * 60_000 }, () => {
    rmSync(CAST_PATH, { force: true });

    const result = runDeckbake(['--execute', '--keep-up']);

    expect(result.status, result.stderr).toBe(0);
    expect(statSync(CAST_PATH).size).toBeGreaterThan(0);
    expect(
      dockerComposePs(),
      '--keep-up should leave at least one container running',
    ).not.toBe('');

    dockerComposeDown();
    expect(dockerComposePs()).toBe('');
  });
});
