import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadAddonPlugins } from './load-addons.js';

// Fixture: writes a fake addon package under <root>/node_modules/<name>/
// with a `deckbake:` metadata field and a tiny CJS-ish ESM entry. Returns
// the package directory.
async function writeAddon(
  root: string,
  name: string,
  meta: Record<string, unknown> | null,
): Promise<void> {
  const pkgDir = join(root, 'node_modules', name);
  await mkdir(pkgDir, { recursive: true });
  await writeFile(
    join(pkgDir, 'package.json'),
    JSON.stringify(
      {
        name,
        version: '0.0.1',
        type: 'module',
        main: './index.js',
        exports: { '.': './index.js', './package.json': './package.json' },
        ...(meta ? { deckbake: meta } : {}),
      },
      null,
      2,
    ),
  );
  const kindLit = JSON.stringify(meta?.['kind'] ?? null);
  const nameLit = JSON.stringify(name);
  const entry = `export default function () { return { name: ${nameLit}, kind: ${kindLit} }; }\n`;
  await writeFile(join(pkgDir, 'index.js'), entry);
}

let workDir = '';

beforeEach(async () => {
  workDir = await mkdtemp(join(tmpdir(), 'deckbake-load-addons-'));
  await writeFile(
    join(workDir, 'package.json'),
    JSON.stringify({ name: 'deck-fixture', version: '0.0.0' }),
  );
});

afterEach(async () => {
  await rm(workDir, { recursive: true, force: true });
});

describe('loadAddonPlugins', () => {
  it('returns empty when no addons are listed', async () => {
    const plugins = await loadAddonPlugins({
      deckDir: workDir,
      addons: [],
      explicitKinds: new Set(),
    });
    expect(plugins).toEqual([]);
  });

  it('loads an auto-wireable recipe addon', async () => {
    await writeAddon(workDir, 'fake-recipe', {
      kind: 'fake',
      factory: 'default',
      autoWire: true,
    });
    const plugins = await loadAddonPlugins({
      deckDir: workDir,
      addons: ['fake-recipe'],
      explicitKinds: new Set(),
    });
    expect(plugins).toHaveLength(1);
    expect(plugins[0]?.kind).toBe('fake');
  });

  it('skips drivers (kind: null)', async () => {
    await writeAddon(workDir, 'fake-driver', {
      kind: null,
      factory: 'default',
      autoWire: true,
    });
    const plugins = await loadAddonPlugins({
      deckDir: workDir,
      addons: ['fake-driver'],
      explicitKinds: new Set(),
    });
    expect(plugins).toEqual([]);
  });

  it('skips recipes with autoWire: false', async () => {
    await writeAddon(workDir, 'manual-recipe', {
      kind: 'manual',
      factory: 'default',
      autoWire: false,
    });
    const plugins = await loadAddonPlugins({
      deckDir: workDir,
      addons: ['manual-recipe'],
      explicitKinds: new Set(),
    });
    expect(plugins).toEqual([]);
  });

  it('skips a recipe whose kind is already explicitly registered', async () => {
    await writeAddon(workDir, 'dup-recipe', {
      kind: 'fake',
      factory: 'default',
      autoWire: true,
    });
    const plugins = await loadAddonPlugins({
      deckDir: workDir,
      addons: ['dup-recipe'],
      explicitKinds: new Set(['fake']),
    });
    expect(plugins).toEqual([]);
  });

  it('silently skips packages without a deckbake: metadata field', async () => {
    await writeAddon(workDir, 'slidev-only', null);
    const plugins = await loadAddonPlugins({
      deckDir: workDir,
      addons: ['slidev-only'],
      explicitKinds: new Set(),
    });
    expect(plugins).toEqual([]);
  });

  it('throws a clear error when an addon is missing from deps', async () => {
    await expect(
      loadAddonPlugins({
        deckDir: workDir,
        addons: ['not-installed'],
        explicitKinds: new Set(),
      }),
    ).rejects.toThrow(/cannot be resolved/);
  });
});
