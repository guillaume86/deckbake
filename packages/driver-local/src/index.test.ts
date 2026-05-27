import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import {
  createLogger,
  createPipelineContext,
  createServiceRegistry,
  type Deck,
  ExecError,
} from '@deckbake/core';
import { describe, expect, it } from 'vitest';
import { local } from './index.js';

function emptyDeck(): Deck {
  return {
    name: 'test',
    path: '/tmp/test.md',
    dir: '/tmp',
    publicDir: 'slides/public',
    outDir: 'out',
    slides: [],
    headmatter: {},
  };
}

describe('driver-local', () => {
  it('registers local:host on buildStart', async () => {
    const services = createServiceRegistry();
    const ctx = createPipelineContext({
      deck: emptyDeck(),
      services,
      logger: createLogger(),
    });
    const driver = local();
    await driver.buildStart?.(ctx);
    expect(services.list()).toContain('local:host');
    const handle = services.require('local:host');
    expect(handle.driver).toBe('local');
    expect(handle.exec).toBeTypeOf('function');
  });

  it('execs a command and returns stdout', async () => {
    const services = createServiceRegistry();
    const ctx = createPipelineContext({
      deck: emptyDeck(),
      services,
      logger: createLogger(),
    });
    await local().buildStart?.(ctx);

    const result = await ctx.exec(
      ['node', '-e', 'process.stdout.write("hello")'],
      { via: 'local:host' },
    );
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe('hello');
  });

  it('fires onStdout once per line (line-buffered)', async () => {
    const services = createServiceRegistry();
    const ctx = createPipelineContext({
      deck: emptyDeck(),
      services,
      logger: createLogger(),
    });
    await local().buildStart?.(ctx);

    const lines: string[] = [];
    const result = await ctx.exec(
      ['node', '-e', 'console.log("a"); console.log("b"); console.log("c")'],
      { via: 'local:host', onStdout: (line) => lines.push(line) },
    );
    expect(result.exitCode).toBe(0);
    expect(lines).toEqual(['a', 'b', 'c']);
  });

  it('throws ExecError on non-zero exit by default', async () => {
    const services = createServiceRegistry();
    const ctx = createPipelineContext({
      deck: emptyDeck(),
      services,
      logger: createLogger(),
    });
    await local().buildStart?.(ctx);

    await expect(
      ctx.exec(
        ['node', '-e', 'process.stderr.write("oops"); process.exit(3)'],
        { via: 'local:host' },
      ),
    ).rejects.toMatchObject({
      name: 'ExecError',
      exitCode: 3,
      stderr: 'oops',
    });
  });

  it('returns the result on non-zero exit when allowNonZero is set', async () => {
    const services = createServiceRegistry();
    const ctx = createPipelineContext({
      deck: emptyDeck(),
      services,
      logger: createLogger(),
    });
    await local().buildStart?.(ctx);

    const result = await ctx.exec(
      ['node', '-e', 'process.stderr.write("oops"); process.exit(3)'],
      { via: 'local:host', allowNonZero: true },
    );
    expect(result.exitCode).toBe(3);
    expect(result.stderr).toBe('oops');
  });

  it('ExecError carries the cmd that failed', async () => {
    const services = createServiceRegistry();
    const ctx = createPipelineContext({
      deck: emptyDeck(),
      services,
      logger: createLogger(),
    });
    await local().buildStart?.(ctx);

    try {
      await ctx.exec(['node', '-e', 'process.exit(7)'], { via: 'local:host' });
      throw new Error('expected throw');
    } catch (err) {
      expect(err).toBeInstanceOf(ExecError);
      const e = err as ExecError;
      expect(e.cmd).toEqual(['node', '-e', 'process.exit(7)']);
      expect(e.exitCode).toBe(7);
    }
  });

  it('interactiveShell returns args verbatim and threads env onto the PTY (no docker boundary)', async () => {
    const services = createServiceRegistry();
    const ctx = createPipelineContext({
      deck: emptyDeck(),
      services,
      logger: createLogger(),
    });
    await local().buildStart?.(ctx);
    const handle = services.require('local:host');

    const spec = handle.interactiveShell?.({
      env: { TERM: 'xterm-256color' },
      args: ['bash', '--rcfile', '/tmp/x'],
    });
    expect(spec?.cmd).toEqual(['bash', '--rcfile', '/tmp/x']);
    expect(spec?.env).toEqual({ TERM: 'xterm-256color' });

    // env: undefined → spec.env is undefined too (don't pass an empty
    // object through to spawnPty for no reason).
    const noEnv = handle.interactiveShell?.({ args: ['bash'] });
    expect(noEnv?.cmd).toEqual(['bash']);
    expect(noEnv?.env).toBeUndefined();
  });

  it('writeText writes to host tmp and returns a cleanup that deletes the file', async () => {
    const services = createServiceRegistry();
    const ctx = createPipelineContext({
      deck: emptyDeck(),
      services,
      logger: createLogger(),
    });
    await local().buildStart?.(ctx);
    const handle = services.require('local:host');

    const written = await handle.writeText?.('hello bash\n', {
      suffix: '.bashrc',
    });
    expect(written?.path).toContain(tmpdir());
    expect(written?.path.endsWith('.bashrc')).toBe(true);

    const onDisk = await readFile(written!.path, 'utf8');
    expect(onDisk).toBe('hello bash\n');

    await written?.cleanup();
    await expect(readFile(written!.path, 'utf8')).rejects.toThrow();
  });
});
