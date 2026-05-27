import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createLogger,
  createPipelineContext,
  createServiceRegistry,
  type Deck,
  type Recipe,
  withSlide,
} from '@deckbake/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { nodeScript } from './index.js';

let workDir = '';

beforeEach(async () => {
  workDir = await mkdtemp(join(tmpdir(), 'deckbake-node-script-'));
});

afterEach(async () => {
  await rm(workDir, { recursive: true, force: true });
});

function makeDeck(): Deck {
  return {
    name: 'test',
    path: join(workDir, 'slides.md'),
    dir: workDir,
    publicDir: 'public',
    outDir: 'out',
    slides: [
      {
        index: 0,
        title: 'hello',
        hidden: false,
        recipe: { kind: 'node-script', options: {} },
        frontmatter: {},
      },
    ],
    headmatter: {},
  };
}

function makeCtxWithFakeExec(deck: Deck, stdout: string) {
  const services = createServiceRegistry();
  services.set('local:host', {
    driver: 'local',
    name: 'host',
    exec: async () => ({ stdout, stderr: '', exitCode: 0 }),
  });
  return withSlide(
    createPipelineContext({
      deck,
      services,
      logger: createLogger(),
      runOptions: { execute: true, keepUp: false, failFast: false },
    }),
    deck.slides[0]!,
  );
}

describe('recipe-node-script / validate', () => {
  it('declares kind node-script', () => {
    expect(nodeScript().kind).toBe('node-script');
  });

  it('declares the exec capability', () => {
    expect(nodeScript().capabilities?.requires).toEqual(['exec']);
  });

  it('flags when neither script nor inline is set', () => {
    const plugin = nodeScript();
    const recipe: Recipe = { kind: 'node-script', options: {} };
    const issues = plugin.validate?.(
      recipe,
      makeCtxWithFakeExec(makeDeck(), ''),
    );
    expect(issues?.[0]).toMatch(/exactly one of \{inline, file\}/);
  });

  it('flags when both script and inline are set', () => {
    const plugin = nodeScript();
    const recipe: Recipe = {
      kind: 'node-script',
      options: { script: 'hello.mjs', inline: 'console.log(1)' },
    };
    const issues = plugin.validate?.(
      recipe,
      makeCtxWithFakeExec(makeDeck(), ''),
    );
    expect(issues?.[0]).toMatch(/exactly one of \{inline, file\}/);
  });

  it('flags missing script file', () => {
    const plugin = nodeScript();
    const recipe: Recipe = {
      kind: 'node-script',
      options: { script: 'nope.mjs' },
    };
    const issues = plugin.validate?.(
      recipe,
      makeCtxWithFakeExec(makeDeck(), ''),
    );
    expect(issues?.[0]).toMatch(/file not found/);
  });

  it('passes when inline content is set', () => {
    const plugin = nodeScript();
    const recipe: Recipe = {
      kind: 'node-script',
      options: { inline: 'console.log("hi")' },
    };
    const issues = plugin.validate?.(
      recipe,
      makeCtxWithFakeExec(makeDeck(), ''),
    );
    expect(issues).toEqual([]);
  });
});

describe('recipe-node-script / record', () => {
  it('writes captured stdout to the artifact path (inline)', async () => {
    const deck = makeDeck();
    const stdout = '\x1b[32m✓\x1b[0m hello from inline\n';
    const ctx = makeCtxWithFakeExec(deck, stdout);

    const plugin = nodeScript();
    const recipe: Recipe = {
      kind: 'node-script',
      options: { inline: 'console.log("hi")' },
    };
    const result = await plugin.record!(ctx, recipe);
    expect(result.artifact).toMatch(/public[/\\]deckbake[/\\]hello\.txt$/);

    const { resolve } = await import('node:path');
    const written = await readFile(
      resolve(process.cwd(), result.artifact),
      'utf8',
    );
    expect(written).toBe(stdout);
    await rm(resolve(process.cwd(), result.artifact), { force: true });
  });

  it('reads script from a file when `script:` is set', async () => {
    const deck = makeDeck();
    const { mkdir } = await import('node:fs/promises');
    await mkdir(join(workDir, 'recipes'), { recursive: true });
    await writeFile(
      join(workDir, 'recipes', 'hello.mjs'),
      'console.log("hi")\n',
    );
    const stdout = 'hi\n';
    const ctx = makeCtxWithFakeExec(deck, stdout);

    const plugin = nodeScript();
    const recipe: Recipe = {
      kind: 'node-script',
      options: { script: 'hello.mjs' },
    };
    const result = await plugin.record!(ctx, recipe);

    const { resolve } = await import('node:path');
    const written = await readFile(
      resolve(process.cwd(), result.artifact),
      'utf8',
    );
    expect(written).toBe(stdout);
    await rm(resolve(process.cwd(), result.artifact), { force: true });
  });

  it('reads script from a file via the canonical `file:` key', async () => {
    const deck = makeDeck();
    const { mkdir } = await import('node:fs/promises');
    await mkdir(join(workDir, 'recipes'), { recursive: true });
    await writeFile(
      join(workDir, 'recipes', 'hello.mjs'),
      'console.log("hi")\n',
    );
    const stdout = 'hi\n';
    const ctx = makeCtxWithFakeExec(deck, stdout);

    const plugin = nodeScript();
    const recipe: Recipe = {
      kind: 'node-script',
      options: { file: 'hello.mjs' },
    };
    const result = await plugin.record!(ctx, recipe);

    const { resolve } = await import('node:path');
    const written = await readFile(
      resolve(process.cwd(), result.artifact),
      'utf8',
    );
    expect(written).toBe(stdout);
    await rm(resolve(process.cwd(), result.artifact), { force: true });
  });
});
