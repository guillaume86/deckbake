import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createLogger,
  createPipelineContext,
  createServiceRegistry,
  DEFAULT_KIND_DEFAULTS,
  type Deck,
  type Recipe,
} from '@deckbake/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { asciinema } from './index.js';

let workDir = '';

beforeEach(async () => {
  workDir = await mkdtemp(join(tmpdir(), 'deckbake-asciinema-'));
});

afterEach(async () => {
  await rm(workDir, { recursive: true, force: true });
});

function makeDeck(): Deck {
  return {
    name: 'test',
    path: join(workDir, 'slides.md'),
    dir: workDir,
    publicDir: 'slides/public',
    outDir: 'out',
    slides: [],
    headmatter: {},
  };
}

function makeCtx(deck: Deck) {
  return createPipelineContext({
    deck,
    services: createServiceRegistry(),
    logger: createLogger(),
    kindDefaults: DEFAULT_KIND_DEFAULTS,
  });
}

describe('recipe-asciinema', () => {
  it('declares kind asciinema', () => {
    const plugin = asciinema({ via: 'local:host' });
    expect(plugin.kind).toBe('asciinema');
  });

  it('validate flags missing tape field', () => {
    const plugin = asciinema({ via: 'local:host' });
    const recipe: Recipe = { kind: 'asciinema', options: {} };
    const issues = plugin.validate?.(recipe, makeCtx(makeDeck())) ?? [];
    expect(issues[0]).toMatch(/required string/);
  });

  it('validate flags missing tape file', () => {
    const plugin = asciinema({ via: 'local:host' });
    const recipe: Recipe = {
      kind: 'asciinema',
      options: { tape: 'nonexistent.sh' },
    };
    const issues = plugin.validate?.(recipe, makeCtx(makeDeck())) ?? [];
    expect(issues[0]).toMatch(/file not found/);
  });

  it('validate passes when tape exists', async () => {
    const deck = makeDeck();
    const tapesDir = join(workDir, 'tapes');
    await rm(tapesDir, { recursive: true, force: true });
    const { mkdir } = await import('node:fs/promises');
    await mkdir(tapesDir, { recursive: true });
    await writeFile(join(tapesDir, 'hello.sh'), '#!/bin/bash\necho hi\n');

    const plugin = asciinema({ via: 'local:host' });
    const recipe: Recipe = {
      kind: 'asciinema',
      options: { tape: 'hello.sh' },
    };
    const issues = plugin.validate?.(recipe, makeCtx(deck)) ?? [];
    expect(issues).toEqual([]);
  });
});
