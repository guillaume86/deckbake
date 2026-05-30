import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  createLogger,
  createPipelineContext,
  createServiceRegistry,
  type Deck,
  type ExecResult,
  type RunOptions,
} from '@deckbake/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { runSpawnMock } = vi.hoisted(() => ({
  runSpawnMock:
    vi.fn<(cmd: readonly string[], opts?: unknown) => Promise<ExecResult>>(),
}));

vi.mock('./spawn.js', () => ({ runSpawn: runSpawnMock }));

const { compose, defaultProjectName } = await import('./index.js');

function emptyDeck(dir = '/tmp/walking-skeleton'): Deck {
  return {
    name: 'test',
    path: `${dir}/slides.md`,
    dir,
    publicDir: 'slides/public',
    outDir: 'out',
    slides: [],
    headmatter: {},
  };
}

function ok(stdout = ''): ExecResult {
  return { stdout, stderr: '', exitCode: 0 };
}
function fail(exitCode: number, stderr = 'boom'): ExecResult {
  return { stdout: '', stderr, exitCode };
}

function makeCtx(
  runOptions: RunOptions,
  deck = emptyDeck(),
): ReturnType<typeof createPipelineContext> {
  return createPipelineContext({
    deck,
    services: createServiceRegistry(),
    logger: createLogger(),
    runOptions,
  });
}

beforeEach(() => {
  runSpawnMock.mockReset();
});

function callArgv(i: number): readonly string[] {
  const call = runSpawnMock.mock.calls[i];
  if (!call) {
    throw new Error(`expected runSpawnMock.mock.calls[${i}] to exist`);
  }
  return call[0];
}

describe('defaultProjectName', () => {
  it('lowercases and sanitises the deck-dir basename', () => {
    expect(defaultProjectName('/foo/bar/My Deck')).toBe('deckbake-my-deck');
    expect(defaultProjectName('/abs/walking-skeleton')).toBe(
      'deckbake-walking-skeleton',
    );
    expect(defaultProjectName('/abs/UPPER_CASE!')).toBe('deckbake-upper-case');
    // Pure-symbol basename collapses to nothing → fallback slug.
    expect(defaultProjectName('/!!!')).toBe('deckbake-deck');
  });
});

describe('compose() — capabilities', () => {
  it('provides exec, interactive-shell, and compose-overrides', () => {
    const driver = compose({ file: 'compose.yaml', services: ['recorder'] });
    expect(driver.capabilities?.provides).toEqual([
      'exec',
      'interactive-shell',
      'compose-overrides',
    ]);
  });

  it('keeps package.json deckbake.provides in sync with the in-code declaration', async () => {
    // The contract (CLAUDE.md) requires the in-code capabilities field and
    // package.json deckbake.provides to agree. They drifted once (package.json
    // omitted compose-overrides, silently breaking `deckbake add` for
    // playwright-bdd); this guards against the regression.
    const driver = compose({ file: 'compose.yaml', services: ['recorder'] });
    const pkg = JSON.parse(
      await readFile(new URL('../package.json', import.meta.url), 'utf8'),
    ) as { deckbake?: { provides?: string[] } };
    expect([...(pkg.deckbake?.provides ?? [])].sort()).toEqual(
      [...(driver.capabilities?.provides ?? [])].sort(),
    );
  });
});

describe('compose() — dry-run short-circuit', () => {
  it('buildStart does not spawn docker or register services in dry-run', async () => {
    const ctx = makeCtx({ execute: false, keepUp: false, failFast: false });
    const driver = compose({ file: 'compose.yaml', services: ['recorder'] });

    await driver.buildStart?.(ctx);

    expect(runSpawnMock).not.toHaveBeenCalled();
    expect(ctx.services.list()).toEqual([]);
  });

  it('buildEnd is a no-op in dry-run', async () => {
    const ctx = makeCtx({ execute: false, keepUp: false, failFast: false });
    const driver = compose({ file: 'compose.yaml', services: ['recorder'] });

    await driver.buildEnd?.(ctx, {
      recorded: 0,
      skipped: 0,
      failed: 0,
      totalMs: 0,
      perKind: {},
    });

    expect(runSpawnMock).not.toHaveBeenCalled();
  });
});

describe('compose() — buildStart', () => {
  it('runs `up -d --wait`, registers compose:<svc>, defaults project name', async () => {
    runSpawnMock.mockResolvedValueOnce(ok());
    const ctx = makeCtx({ execute: true, keepUp: false, failFast: false });
    const driver = compose({ file: 'compose.yaml', services: ['recorder'] });

    await driver.buildStart?.(ctx);

    expect(runSpawnMock).toHaveBeenCalledTimes(1);
    const argv = callArgv(0);
    expect(argv).toEqual([
      'docker',
      'compose',
      '-p',
      'deckbake-walking-skeleton',
      '-f',
      expect.stringMatching(/walking-skeleton[\\/]compose\.yaml$/),
      'up',
      '-d',
      '--wait',
      'recorder',
    ]);

    expect(ctx.services.list()).toContain('compose:recorder');
    const handle = ctx.services.require('compose:recorder');
    expect(handle.driver).toBe('compose');
    expect(handle.name).toBe('recorder');
    expect(handle.exec).toBeTypeOf('function');
  });

  it('appends --build when opts.build is true', async () => {
    runSpawnMock.mockResolvedValueOnce(ok());
    const ctx = makeCtx({ execute: true, keepUp: false, failFast: false });
    const driver = compose({
      file: 'compose.yaml',
      services: ['recorder'],
      build: true,
    });

    await driver.buildStart?.(ctx);

    const argv = callArgv(0);
    expect(argv).toContain('--build');
  });

  it('uses an explicit project when provided', async () => {
    runSpawnMock.mockResolvedValueOnce(ok());
    const ctx = makeCtx({ execute: true, keepUp: false, failFast: false });
    const driver = compose({
      file: 'compose.yaml',
      services: ['recorder'],
      project: 'custom-name',
    });

    await driver.buildStart?.(ctx);

    const argv = callArgv(0);
    expect(argv).toContain('custom-name');
    expect(argv).not.toContain('deckbake-walking-skeleton');
  });

  it('throws ExecError when `up` fails', async () => {
    runSpawnMock.mockResolvedValueOnce(fail(1, 'no such image'));
    const ctx = makeCtx({ execute: true, keepUp: false, failFast: false });
    const driver = compose({ file: 'compose.yaml', services: ['recorder'] });

    await expect(driver.buildStart?.(ctx)).rejects.toMatchObject({
      name: 'ExecError',
      exitCode: 1,
    });
    expect(ctx.services.list()).toEqual([]);
  });
});

describe('compose() — buildEnd', () => {
  const summary = {
    recorded: 0,
    skipped: 0,
    failed: 0,
    totalMs: 0,
    perKind: {},
  };

  it('skips down when --keep-up is set', async () => {
    runSpawnMock.mockResolvedValueOnce(ok()); // for buildStart's up
    const ctx = makeCtx({ execute: true, keepUp: true, failFast: false });
    const driver = compose({ file: 'compose.yaml', services: ['recorder'] });

    await driver.buildStart?.(ctx);
    runSpawnMock.mockClear();

    await driver.buildEnd?.(ctx, summary);

    expect(runSpawnMock).not.toHaveBeenCalled();
  });

  it('runs `down -v` by default', async () => {
    runSpawnMock.mockResolvedValueOnce(ok()); // up
    runSpawnMock.mockResolvedValueOnce(ok()); // down
    const ctx = makeCtx({ execute: true, keepUp: false, failFast: false });
    const driver = compose({ file: 'compose.yaml', services: ['recorder'] });

    await driver.buildStart?.(ctx);
    await driver.buildEnd?.(ctx, summary);

    expect(runSpawnMock).toHaveBeenCalledTimes(2);
    const downArgv = callArgv(1);
    expect(downArgv).toEqual([
      'docker',
      'compose',
      '-p',
      'deckbake-walking-skeleton',
      '-f',
      expect.stringMatching(/walking-skeleton[\\/]compose\.yaml$/),
      'down',
      '-v',
    ]);
  });

  it('logs (does not throw) when down exits non-zero', async () => {
    runSpawnMock.mockResolvedValueOnce(ok()); // up
    runSpawnMock.mockResolvedValueOnce(fail(1, 'network in use'));
    const ctx = makeCtx({ execute: true, keepUp: false, failFast: false });
    const driver = compose({ file: 'compose.yaml', services: ['recorder'] });

    await driver.buildStart?.(ctx);
    await expect(driver.buildEnd?.(ctx, summary)).resolves.toBeUndefined();
  });
});

describe('compose() — override auto-discovery', () => {
  let tmpDeck = '';

  beforeEach(async () => {
    tmpDeck = await mkdtemp(join(tmpdir(), 'driver-compose-overrides-'));
    await writeFile(join(tmpDeck, 'compose.yaml'), 'services: {}\n');
  });

  afterEach(async () => {
    await rm(tmpDeck, { recursive: true, force: true });
  });

  function deckOnTmp(): Deck {
    return {
      name: 'test',
      path: join(tmpDeck, 'slides.md'),
      dir: tmpDeck,
      publicDir: 'public',
      outDir: 'out',
      slides: [],
      headmatter: {},
    };
  }

  it('appends -f for each .deckbake/*.compose.yaml in alphabetical order', async () => {
    const dotDeckbake = join(tmpDeck, '.deckbake');
    await mkdir(dotDeckbake, { recursive: true });
    await writeFile(join(dotDeckbake, 'b-recipe.compose.yaml'), 'services: {}');
    await writeFile(join(dotDeckbake, 'a-recipe.compose.yaml'), 'services: {}');
    // Files not matching the suffix are ignored.
    await writeFile(join(dotDeckbake, 'ignored.yaml'), 'services: {}');
    await writeFile(join(dotDeckbake, 'something.txt'), 'noise');

    runSpawnMock.mockResolvedValueOnce(ok());
    const ctx = makeCtx(
      { execute: true, keepUp: false, failFast: false },
      deckOnTmp(),
    );
    const driver = compose({ file: 'compose.yaml', services: ['recorder'] });

    await driver.buildStart?.(ctx);

    const argv = callArgv(0);
    // Two -f flags after the main file: a-recipe, then b-recipe (alphabetical).
    const mainIdx = argv.findIndex((a) => a.endsWith('compose.yaml')); // first compose.yaml
    expect(argv[mainIdx + 1]).toBe('-f');
    expect(argv[mainIdx + 2]).toMatch(/a-recipe\.compose\.yaml$/);
    expect(argv[mainIdx + 3]).toBe('-f');
    expect(argv[mainIdx + 4]).toMatch(/b-recipe\.compose\.yaml$/);
    // ignored.yaml + something.txt are absent.
    expect(argv.some((a) => a.endsWith('ignored.yaml'))).toBe(false);
    expect(argv.some((a) => a.endsWith('something.txt'))).toBe(false);
  });

  it('runs without overrides when .deckbake/ is absent', async () => {
    runSpawnMock.mockResolvedValueOnce(ok());
    const ctx = makeCtx(
      { execute: true, keepUp: false, failFast: false },
      deckOnTmp(),
    );
    const driver = compose({ file: 'compose.yaml', services: ['recorder'] });

    await driver.buildStart?.(ctx);

    const argv = callArgv(0);
    // Exactly one -f (the main compose file), no overrides.
    expect(argv.filter((a) => a === '-f')).toHaveLength(1);
  });

  it('uses the override-augmented argv on down as well', async () => {
    const dotDeckbake = join(tmpDeck, '.deckbake');
    await mkdir(dotDeckbake, { recursive: true });
    await writeFile(join(dotDeckbake, 'x.compose.yaml'), 'services: {}');

    runSpawnMock.mockResolvedValueOnce(ok()); // up
    runSpawnMock.mockResolvedValueOnce(ok()); // down
    const ctx = makeCtx(
      { execute: true, keepUp: false, failFast: false },
      deckOnTmp(),
    );
    const driver = compose({ file: 'compose.yaml', services: ['recorder'] });

    await driver.buildStart?.(ctx);
    await driver.buildEnd?.(ctx, {
      recorded: 0,
      skipped: 0,
      failed: 0,
      totalMs: 0,
      perKind: {},
    });

    const downArgv = callArgv(1);
    expect(downArgv).toContain('down');
    expect(downArgv.some((a) => a.endsWith('x.compose.yaml'))).toBe(true);
  });
});

describe('compose() — interactiveShell builder', () => {
  it('builds `docker compose ... exec -it <svc> <args>` when no env is passed', async () => {
    runSpawnMock.mockResolvedValueOnce(ok());
    const ctx = makeCtx({ execute: true, keepUp: false, failFast: false });
    const driver = compose({ file: 'compose.yaml', services: ['recorder'] });
    await driver.buildStart?.(ctx);

    const handle = ctx.services.require('compose:recorder');
    const spec = handle.interactiveShell?.({ args: ['bash'] });

    expect(spec?.cmd).toEqual([
      'docker',
      'compose',
      '-p',
      'deckbake-walking-skeleton',
      '-f',
      expect.stringMatching(/walking-skeleton[\\/]compose\.yaml$/),
      'exec',
      '-it',
      'recorder',
      'bash',
    ]);
    // env stays out of spec.env because it's baked into spec.cmd as -e flags
    // (none in this case); the host PTY would discard it anyway.
    expect(spec?.env).toBeUndefined();
  });

  it('injects env as -e K=V flags before the service name', async () => {
    runSpawnMock.mockResolvedValueOnce(ok());
    const ctx = makeCtx({ execute: true, keepUp: false, failFast: false });
    const driver = compose({ file: 'compose.yaml', services: ['recorder'] });
    await driver.buildStart?.(ctx);

    const handle = ctx.services.require('compose:recorder');
    const spec = handle.interactiveShell?.({
      env: { TERM: 'xterm-256color', PAGER: 'cat' },
      args: ['bash', '--rcfile', '/tmp/x'],
    });

    expect(spec?.cmd).toContain('-e');
    expect(spec?.cmd).toContain('TERM=xterm-256color');
    expect(spec?.cmd).toContain('PAGER=cat');
    const svcIdx = spec?.cmd.indexOf('recorder') ?? -1;
    expect(spec?.cmd[svcIdx + 1]).toBe('bash');
    expect(spec?.cmd[svcIdx + 2]).toBe('--rcfile');
    expect(spec?.cmd[svcIdx + 3]).toBe('/tmp/x');
    // env flags sit between `-it` and the service name.
    expect(svcIdx).toBeGreaterThan(
      spec?.cmd.indexOf('TERM=xterm-256color') ?? -1,
    );
  });
});

describe('compose() — writeText', () => {
  it('shells out to `docker compose cp <staging> <svc>:<containerPath>` and returns the container path', async () => {
    runSpawnMock.mockResolvedValueOnce(ok()); // up
    const ctx = makeCtx({ execute: true, keepUp: false, failFast: false });
    const driver = compose({ file: 'compose.yaml', services: ['recorder'] });
    await driver.buildStart?.(ctx);
    runSpawnMock.mockClear();
    runSpawnMock.mockResolvedValueOnce(ok()); // cp

    const handle = ctx.services.require('compose:recorder');
    const written = await handle.writeText?.('hello\n', { suffix: '.bashrc' });

    expect(written?.path).toMatch(/^\/tmp\/deckbake-[0-9a-f]{16}\.bashrc$/);

    const cpArgv = callArgv(0);
    expect(cpArgv[0]).toBe('docker');
    expect(cpArgv).toContain('cp');
    const cpIdx = cpArgv.indexOf('cp');
    // staging path is absolute and exists; container target uses the service name
    expect(cpArgv[cpIdx + 1]).toMatch(/payload\.bashrc$/);
    expect(cpArgv[cpIdx + 2]).toBe(`recorder:${written?.path}`);
  });

  it('cleanup runs `docker compose exec -T <svc> rm -f <containerPath>` and swallows errors', async () => {
    runSpawnMock.mockResolvedValueOnce(ok()); // up
    const ctx = makeCtx({ execute: true, keepUp: false, failFast: false });
    const driver = compose({ file: 'compose.yaml', services: ['recorder'] });
    await driver.buildStart?.(ctx);
    runSpawnMock.mockClear();
    runSpawnMock.mockResolvedValueOnce(ok()); // cp
    runSpawnMock.mockResolvedValueOnce(fail(1, 'container gone')); // rm

    const handle = ctx.services.require('compose:recorder');
    const written = await handle.writeText?.('hi', { suffix: '.bashrc' });

    // Cleanup must not throw even if the container-side rm fails.
    await expect(written?.cleanup()).resolves.toBeUndefined();

    const rmArgv = callArgv(1);
    expect(rmArgv).toContain('rm');
    expect(rmArgv).toContain('-f');
    expect(rmArgv[rmArgv.length - 1]).toBe(written?.path);
  });

  it('throws ExecError when `docker compose cp` exits non-zero', async () => {
    runSpawnMock.mockResolvedValueOnce(ok()); // up
    const ctx = makeCtx({ execute: true, keepUp: false, failFast: false });
    const driver = compose({ file: 'compose.yaml', services: ['recorder'] });
    await driver.buildStart?.(ctx);
    runSpawnMock.mockClear();
    runSpawnMock.mockResolvedValueOnce(fail(1, 'No such file')); // cp

    const handle = ctx.services.require('compose:recorder');
    await expect(
      handle.writeText?.('x', { suffix: '.bashrc' }),
    ).rejects.toMatchObject({ name: 'ExecError', exitCode: 1 });
  });
});

describe('compose() — composeExec', () => {
  async function setupHandle(): Promise<
    ReturnType<typeof createPipelineContext>
  > {
    runSpawnMock.mockResolvedValueOnce(ok()); // for up
    const ctx = makeCtx({ execute: true, keepUp: false, failFast: false });
    const driver = compose({ file: 'compose.yaml', services: ['recorder'] });
    await driver.buildStart?.(ctx);
    runSpawnMock.mockClear();
    return ctx;
  }

  it('builds the docker compose exec argv with -T + service + cmd', async () => {
    const ctx = await setupHandle();
    runSpawnMock.mockResolvedValueOnce(ok('hi'));

    await ctx.exec(['echo', 'hi'], { via: 'compose:recorder' });

    const argv = callArgv(0);
    expect(argv).toEqual([
      'docker',
      'compose',
      '-p',
      'deckbake-walking-skeleton',
      '-f',
      expect.stringMatching(/walking-skeleton[\\/]compose\.yaml$/),
      'exec',
      '-T',
      'recorder',
      'echo',
      'hi',
    ]);
  });

  it('threads cwd through as --workdir and env as -e K=V', async () => {
    const ctx = await setupHandle();
    runSpawnMock.mockResolvedValueOnce(ok());

    await ctx.exec(['ls'], {
      via: 'compose:recorder',
      cwd: '/work',
      env: { FOO: 'bar' },
    });

    const argv = callArgv(0);
    expect(argv).toContain('--workdir');
    expect(argv).toContain('/work');
    expect(argv).toContain('-e');
    expect(argv).toContain('FOO=bar');
    // service + cmd come after the flags
    const serviceIdx = argv.indexOf('recorder');
    expect(serviceIdx).toBeGreaterThan(argv.indexOf('--workdir'));
    expect(serviceIdx).toBeGreaterThan(argv.indexOf('FOO=bar'));
  });

  it('throws ExecError on non-zero exit', async () => {
    const ctx = await setupHandle();
    runSpawnMock.mockResolvedValueOnce(fail(2, 'nope'));

    await expect(
      ctx.exec(['false'], { via: 'compose:recorder' }),
    ).rejects.toMatchObject({
      name: 'ExecError',
      exitCode: 2,
      cmd: ['false'],
    });
  });

  it('returns the result when allowNonZero is set', async () => {
    const ctx = await setupHandle();
    runSpawnMock.mockResolvedValueOnce(fail(2, 'nope'));

    const result = await ctx.exec(['false'], {
      via: 'compose:recorder',
      allowNonZero: true,
    });
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toBe('nope');
  });

  it('rewrites absolute host paths under a declared mount to container paths', async () => {
    runSpawnMock.mockResolvedValueOnce(ok()); // up
    const ctx = makeCtx({ execute: true, keepUp: false, failFast: false });
    const driver = compose({
      file: 'compose.yaml',
      services: ['recorder'],
      mounts: [{ host: 'tapes', container: '/work/tapes' }],
    });
    await driver.buildStart?.(ctx);
    runSpawnMock.mockClear();
    runSpawnMock.mockResolvedValueOnce(ok());

    // The recipe emits an absolute host path. Build it the same way the
    // driver builds the mount prefix so the test is portable across
    // POSIX/Windows (path.resolve disagrees on /tmp).
    const hostTape = resolve('/tmp/walking-skeleton', 'tapes', 'hello.sh');
    await ctx.exec(['asciinema-automation', hostTape, 'out.cast'], {
      via: 'compose:recorder',
    });

    const argv = callArgv(0);
    expect(argv).toContain('out.cast');
    expect(argv).toContain('/work/tapes/hello.sh');
    expect(argv).not.toContain(hostTape);
  });
});
