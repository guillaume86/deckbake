import {
  createLogger,
  createPipelineContext,
  createServiceRegistry,
  DEFAULT_KIND_DEFAULTS,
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
      kindDefaults: DEFAULT_KIND_DEFAULTS,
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
      kindDefaults: DEFAULT_KIND_DEFAULTS,
    });
    await local().buildStart?.(ctx);

    const result = await ctx.exec(
      ['node', '-e', 'process.stdout.write("hello")'],
      { via: 'local:host' },
    );
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe('hello');
  });

  it('throws ExecError on non-zero exit by default', async () => {
    const services = createServiceRegistry();
    const ctx = createPipelineContext({
      deck: emptyDeck(),
      services,
      logger: createLogger(),
      kindDefaults: DEFAULT_KIND_DEFAULTS,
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
      kindDefaults: DEFAULT_KIND_DEFAULTS,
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
      kindDefaults: DEFAULT_KIND_DEFAULTS,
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
});
