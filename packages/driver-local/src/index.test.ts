import {
  createLogger,
  createPipelineContext,
  createServiceRegistry,
  DEFAULT_KIND_DEFAULTS,
  type Deck,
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

  it('captures stderr and non-zero exit', async () => {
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
      { via: 'local:host' },
    );
    expect(result.exitCode).toBe(3);
    expect(result.stderr).toBe('oops');
  });
});
