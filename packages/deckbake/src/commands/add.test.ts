import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { spawnSyncMock } = vi.hoisted(() => ({
  spawnSyncMock: vi.fn(),
}));

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return { ...actual, spawnSync: spawnSyncMock };
});

const { runAdd } = await import('./add.js');

let projectDir = '';

beforeEach(async () => {
  projectDir = await mkdtemp(join(tmpdir(), 'deckbake-add-'));
  await writeFile(
    join(projectDir, 'slides.md'),
    '---\ntitle: Test\naddons: []\n---\n',
  );
  await writeFile(
    join(projectDir, 'package.json'),
    JSON.stringify({ name: 'test-project', version: '0.0.0' }),
  );
  spawnSyncMock.mockReset();
  spawnSyncMock.mockReturnValue({
    status: 0,
    signal: null,
    stdout: '',
    stderr: '',
    pid: 0,
    output: [],
  });
});

afterEach(async () => {
  await rm(projectDir, { recursive: true, force: true });
});

async function stageInstalledRecipe(name: string, kind: string): Promise<void> {
  const pkgDir = join(
    projectDir,
    'node_modules',
    '@deckbake',
    `recipe-${name}`,
  );
  await mkdir(pkgDir, { recursive: true });
  await writeFile(
    join(pkgDir, 'package.json'),
    JSON.stringify({
      name: `@deckbake/recipe-${name}`,
      version: '0.0.0',
      deckbake: {
        kind,
        factory: 'default',
        autoWire: true,
        requires: { capabilities: ['exec'] },
      },
    }),
  );
}

describe('runAdd — skip install when already resolvable', () => {
  it('skips the install command when the package is already on disk', async () => {
    await stageInstalledRecipe('node-script', 'node-script');

    await runAdd({
      projectDir,
      deckPath: join(projectDir, 'slides.md'),
      name: 'node-script',
      withExample: false,
      silent: true,
    });

    expect(spawnSyncMock).not.toHaveBeenCalled();
    // slides.md addon edit still happens.
    const md = await readFile(join(projectDir, 'slides.md'), 'utf8');
    expect(md).toMatch(/@deckbake\/recipe-node-script/);
  });

  it('calls the install command when the package is NOT on disk', async () => {
    // Use a name that definitely isn't in any registry / workspace.
    await expect(
      runAdd({
        projectDir,
        deckPath: join(projectDir, 'slides.md'),
        name: 'nonexistent-pkg-xyz',
        withExample: false,
        silent: true,
      }),
    ).rejects.toThrow(/could not install/);
    // Both short-name candidates get tried (recipe-* and driver-*).
    expect(spawnSyncMock).toHaveBeenCalled();
  });
});
