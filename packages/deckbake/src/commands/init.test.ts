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

const { runInit } = await import('./init.js');

let projectDir = '';

async function stagePackage(name: string, deckbake?: unknown): Promise<void> {
  const pkgDir = join(projectDir, 'node_modules', ...name.split('/'));
  await mkdir(pkgDir, { recursive: true });
  await writeFile(
    join(pkgDir, 'package.json'),
    JSON.stringify({
      name,
      version: '0.0.0',
      ...(deckbake ? { deckbake } : {}),
    }),
  );
}

async function writePkg(scripts: Record<string, string> = {}): Promise<void> {
  await writeFile(
    join(projectDir, 'package.json'),
    JSON.stringify(
      {
        name: 'test-project',
        version: '0.0.0',
        devDependencies: { '@slidev/cli': '^52.0.0' },
        scripts,
      },
      null,
      2,
    ),
  );
}

async function readPkg(): Promise<{ scripts?: Record<string, string> }> {
  return JSON.parse(
    await readFile(join(projectDir, 'package.json'), 'utf8'),
  ) as { scripts?: Record<string, string> };
}

const deckPath = (): string => join(projectDir, 'slides.md');

beforeEach(async () => {
  projectDir = await mkdtemp(join(tmpdir(), 'deckbake-init-'));
  await writeFile(
    join(projectDir, 'slides.md'),
    '---\ntitle: Test\naddons: []\n---\n',
  );
  await writePkg();
  // Stage deckbake so installMetapackage() short-circuits, and node-script so
  // the internal runAdd resolves it from disk instead of shelling out.
  await stagePackage('deckbake');
  await stagePackage('@deckbake/recipe-node-script', {
    kind: 'node-script',
    factory: 'default',
    autoWire: true,
    requires: { capabilities: ['exec'] },
  });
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

describe('runInit', () => {
  it('adds build:deck/check:deck/build scripts and a gitignore entry', async () => {
    await runInit({
      projectDir,
      deckPath: deckPath(),
      withExample: false,
      silent: true,
    });

    const pkg = await readPkg();
    expect(pkg.scripts?.['build:deck']).toBe('deckbake build');
    expect(pkg.scripts?.['check:deck']).toBe('deckbake build --dry-run');
    expect(pkg.scripts?.['build']).toBe('deckbake build && slidev build');

    const gitignore = await readFile(join(projectDir, '.gitignore'), 'utf8');
    expect(
      gitignore.split(/\r?\n/).some((l) => l.trim() === 'public/deckbake/'),
    ).toBe(true);

    // deckbake + node-script are staged on disk → nothing shells out.
    expect(spawnSyncMock).not.toHaveBeenCalled();
  });

  it("rewrites an existing 'slidev build' script to bake first", async () => {
    await writePkg({ build: 'slidev build' });
    await runInit({
      projectDir,
      deckPath: deckPath(),
      withExample: false,
      silent: true,
    });
    expect((await readPkg()).scripts?.['build']).toBe(
      'deckbake build && slidev build',
    );
  });

  it('leaves a non-slidev build script untouched', async () => {
    await writePkg({ build: 'vite build' });
    await runInit({
      projectDir,
      deckPath: deckPath(),
      withExample: false,
      silent: true,
    });
    expect((await readPkg()).scripts?.['build']).toBe('vite build');
  });

  it('is idempotent — re-running adds no duplicate scripts or gitignore lines', async () => {
    const opts = {
      projectDir,
      deckPath: deckPath(),
      withExample: false,
      silent: true,
    };
    await runInit(opts);
    await runInit(opts);

    const gitignore = await readFile(join(projectDir, '.gitignore'), 'utf8');
    const entries = gitignore
      .split(/\r?\n/)
      .filter((l) => l.trim() === 'public/deckbake/');
    expect(entries).toHaveLength(1);
    // build was rewritten once, not double-prefixed on the second run.
    expect((await readPkg()).scripts?.['build']).toBe(
      'deckbake build && slidev build',
    );
  });

  it('refuses to run when @slidev/cli is not a dependency', async () => {
    await writeFile(
      join(projectDir, 'package.json'),
      JSON.stringify({ name: 'not-slidev', version: '0.0.0' }),
    );
    await expect(
      runInit({
        projectDir,
        deckPath: deckPath(),
        withExample: false,
        silent: true,
      }),
    ).rejects.toThrow(/Slidev project|@slidev\/cli/);
  });
});
