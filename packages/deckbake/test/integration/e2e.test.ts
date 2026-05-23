// Full --execute path: builds the verify Docker image and runs the
// walking-skeleton end-to-end, asserting the cast lands and Slidev's dist
// references it. Gated by DECKBAKE_E2E=1 because it's slow (~30-60s) and
// requires Docker — pnpm test:e2e (root script) sets the flag.

import { spawnSync } from 'node:child_process';
import { readFileSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..', '..', '..', '..');
const EXAMPLE_DIR = join(REPO_ROOT, 'examples', 'walking-skeleton');
const VERIFY_SH = join(EXAMPLE_DIR, 'verify.sh');
const CAST_PATH = join(EXAMPLE_DIR, 'slides', 'public', 'casts', 'hello.cast');
const DIST_DIR = join(EXAMPLE_DIR, 'slides', 'dist');

const isEnabled = process.env['DECKBAKE_E2E'] === '1';

describe.skipIf(!isEnabled)('walking-skeleton e2e (Docker)', () => {
  it('verify.sh records a valid asciicast', { timeout: 5 * 60_000 }, () => {
    rmSync(CAST_PATH, { force: true });

    const result = spawnSync('bash', [VERIFY_SH], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      timeout: 5 * 60_000,
    });

    expect(result.status, result.stderr).toBe(0);
    const stat = statSync(CAST_PATH);
    expect(stat.size).toBeGreaterThan(0);

    const header = readFileSync(CAST_PATH, 'utf8').split('\n')[0] ?? '';
    const parsed = JSON.parse(header) as { version: number; width: number };
    expect(parsed.version).toBe(2);
    expect(parsed.width).toBe(100);
  });

  it('verify.sh slidev produces a dist embedding the cast', {
    timeout: 5 * 60_000,
  }, () => {
    rmSync(DIST_DIR, { recursive: true, force: true });

    const result = spawnSync('bash', [VERIFY_SH, 'slidev'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      timeout: 5 * 60_000,
    });

    expect(result.status, result.stderr).toBe(0);
    expect(statSync(join(DIST_DIR, 'index.html')).size).toBeGreaterThan(0);
    expect(
      statSync(join(DIST_DIR, 'casts', 'hello.cast')).size,
    ).toBeGreaterThan(0);
  });
});
