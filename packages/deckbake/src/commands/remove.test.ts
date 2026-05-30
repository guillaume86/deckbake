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
const { runRemove } = await import('./remove.js');

let projectDir = '';

async function stageDriverCompose(): Promise<void> {
  const pkgDir = join(
    projectDir,
    'node_modules',
    '@deckbake',
    'driver-compose',
  );
  await mkdir(pkgDir, { recursive: true });
  await writeFile(
    join(pkgDir, 'package.json'),
    JSON.stringify({
      name: '@deckbake/driver-compose',
      version: '0.0.0',
      deckbake: {
        kind: null,
        factory: 'default',
        autoWire: false,
        provides: ['exec', 'interactive-shell', 'compose-overrides'],
        configHint:
          "compose({ file: 'compose.yaml', services: ['<service-name>'] })",
      },
    }),
  );
}

const deckPath = (): string => join(projectDir, 'slides.md');
const configPath = (): string => join(projectDir, 'deckbake.config.ts');

beforeEach(async () => {
  projectDir = await mkdtemp(join(tmpdir(), 'deckbake-remove-'));
  await writeFile(
    join(projectDir, 'slides.md'),
    '---\ntitle: Test\naddons: []\n---\n',
  );
  await writeFile(
    join(projectDir, 'package.json'),
    JSON.stringify({ name: 'test-project', version: '0.0.0' }),
  );
  await stageDriverCompose();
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

describe('runRemove', () => {
  it('throws when the package is not installed', async () => {
    await expect(
      runRemove({
        projectDir,
        deckPath: deckPath(),
        name: 'definitely-absent-xyz',
        silent: true,
      }),
    ).rejects.toThrow(/not installed/);
  });

  it('resolves a short driver name to the scoped package and uninstalls it', async () => {
    await runRemove({
      projectDir,
      deckPath: deckPath(),
      name: 'compose',
      silent: true,
    });
    expect(spawnSyncMock).toHaveBeenCalledTimes(1);
    // The uninstall command targets the fully-resolved scoped package name.
    expect(JSON.stringify(spawnSyncMock.mock.calls)).toContain(
      '@deckbake/driver-compose',
    );
  });

  it('add → remove round-trips deckbake.config.ts without orphaned blank lines', async () => {
    await runAdd({
      projectDir,
      deckPath: deckPath(),
      name: '@deckbake/driver-compose',
      withExample: false,
      silent: true,
    });
    const afterAdd = await readFile(configPath(), 'utf8');
    expect(afterAdd).toContain(
      '@deckbake/driver-compose — uncomment and configure:',
    );

    await runRemove({
      projectDir,
      deckPath: deckPath(),
      name: '@deckbake/driver-compose',
      silent: true,
    });
    const afterRemove = await readFile(configPath(), 'utf8');
    // The commented hint block is gone…
    expect(afterRemove).not.toContain('@deckbake/driver-compose');
    // …and no run of >1 consecutive blank lines was left behind.
    expect(afterRemove).not.toMatch(/\n\n\n/);
  });
});
