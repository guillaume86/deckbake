// End-to-end CLI tests driving the built deckbake binary against the
// walking-skeleton example deck. Catches regressions across the full chain:
// parseArgs → jiti config load → parseDeck → runBuild → resolveArtifact.
//
// These tests require:
//   1. packages/deckbake/dist/cli.js to exist (the workspace's `pnpm typecheck`
//      gate runs `tsc -b` which produces it).
//   2. The walking-skeleton example to be installed (covered by the workspace
//      `pnpm install`).
//
// They do NOT require asciinema or Docker — they only exercise the dry-run
// path (the actual-execute path lives in e2e.test.ts).

import { type SpawnSyncReturns, spawnSync } from 'node:child_process';
import { existsSync, renameSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..', '..', '..', '..');
const EXAMPLE_DIR = join(REPO_ROOT, 'examples', 'walking-skeleton');
const CLI_PATH = join(REPO_ROOT, 'packages', 'deckbake', 'dist', 'cli.js');
const TAPE_PATH = join(EXAMPLE_DIR, 'recipes', 'hello.sh');

beforeAll(() => {
  if (!existsSync(CLI_PATH)) {
    throw new Error(
      `CLI not built at ${CLI_PATH}. Run 'pnpm -r build' before this test.`,
    );
  }
});

function runCli(args: string[]): SpawnSyncReturns<string> {
  return spawnSync(process.execPath, [CLI_PATH, ...args], {
    cwd: EXAMPLE_DIR,
    encoding: 'utf8',
    timeout: 20_000,
  });
}

describe('deckbake CLI', () => {
  let renamed: string | null = null;

  afterEach(() => {
    if (renamed) {
      renameSync(renamed, TAPE_PATH);
      renamed = null;
    }
  });

  it('--help prints usage and exits 0', () => {
    const result = runCli(['--help']);
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/deckbake <command>/);
    expect(result.stdout).toMatch(/--dry-run/);
    expect(result.stdout).toMatch(/--keep-up/);
    expect(result.stdout).toMatch(/\bbuild\b/);
    expect(result.stdout).toMatch(/\binit\b/);
    expect(result.stdout).toMatch(/\badd\b/);
    expect(result.stdout).toMatch(/\bremove\b/);
  });

  it('exits non-zero for an unknown command', () => {
    const result = runCli(['frobnicate']);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/unknown command 'frobnicate'/);
  });

  it("'add' without a name argument exits non-zero", () => {
    const result = runCli(['add']);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/missing plugin name/);
  });

  it("'remove' without a name argument exits non-zero", () => {
    const result = runCli(['remove']);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/missing plugin name/);
  });

  it('build --dry-run lists each recipe by kind and exits 0', () => {
    const result = runCli(['build', '--dry-run']);
    expect(result.status).toBe(0);
    // Phase 3: dry-run output flows through startTask, so the pieces
    // (label, kind tag, `(dry-run)` marker) all appear on the recipe
    // row but slot ordering differs from the pre-Phase-3 format.
    expect(result.stdout).toMatch(/slide 2 "hello"/);
    expect(result.stdout).toMatch(/\[asciinema\]/);
    expect(result.stdout).toMatch(/\(dry-run\)/);
    expect(result.stdout).toMatch(/Summary/);
  });

  it('build --dry-run surfaces a missing tape as a non-zero exit', () => {
    renamed = `${TAPE_PATH}.bak`;
    renameSync(TAPE_PATH, renamed);

    const result = runCli(['build', '--dry-run']);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/tape: file not found/);
  });

  it('exits non-zero when the deck is missing', () => {
    const result = runCli([
      'build',
      '--dry-run',
      '--deck',
      'does-not-exist.md',
    ]);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/deck not found/);
  });

  it('exits non-zero when the config is missing', () => {
    const result = runCli([
      'build',
      '--dry-run',
      '--config',
      'does-not-exist.ts',
    ]);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/config not found/);
  });
});
