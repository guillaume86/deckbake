import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runBuild } from './runtime.js';
import type { DeckbakeConfig, DeckbakePlugin, Logger } from './types.js';

let workDir = '';
let deckPath = '';

beforeEach(async () => {
  workDir = await mkdtemp(join(tmpdir(), 'deckbake-runtime-'));
  deckPath = join(workDir, 'slides.md');
  await writeFile(
    deckPath,
    `---
title: alpha
recipe:
  fake:
    payload: a
---

# Alpha

---
title: beta
recipe:
  fake:
    payload: b
    artifact: custom.fake
---

# Beta
`,
    'utf8',
  );
});

afterEach(async () => {
  await rm(workDir, { recursive: true, force: true });
});

function silentLogger(): Logger {
  return { step: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

function makeDriver(): DeckbakePlugin {
  return {
    name: 'mock-driver',
    buildStart(ctx) {
      ctx.services.set('mock:exec', {
        driver: 'mock',
        name: 'exec',
        exec: async () => ({ stdout: 'ok', stderr: '', exitCode: 0 }),
      });
    },
  };
}

describe('runBuild', () => {
  it('runs validate and record for every recipe in execute mode', async () => {
    const validate = vi.fn(() => []);
    const record = vi.fn(async () => ({
      artifact: 'x.fake',
      bytes: 0,
      durationMs: 1,
    }));
    const plugin: DeckbakePlugin = {
      name: 'recipe-fake',
      kind: 'fake',
      validate,
      record,
    };
    const config: DeckbakeConfig = { plugins: [makeDriver(), plugin] };

    const result = await runBuild(config, deckPath, {
      execute: true,
      logger: silentLogger(),
      kindDefaults: { fake: { subdir: 'fake', ext: 'fake' } },
    });

    expect(validate).toHaveBeenCalledTimes(2);
    expect(record).toHaveBeenCalledTimes(2);
    expect(result.summary.recorded).toBe(2);
    expect(result.summary.failed).toBe(0);
    expect(result.summary.perKind.fake?.count).toBe(2);
    expect(result.issues).toHaveLength(0);
  });

  it('skips record in dry-run mode and emits no failures', async () => {
    const record = vi.fn();
    const plugin: DeckbakePlugin = {
      name: 'recipe-fake',
      kind: 'fake',
      record,
    };
    const config: DeckbakeConfig = { plugins: [makeDriver(), plugin] };

    const result = await runBuild(config, deckPath, {
      execute: false,
      logger: silentLogger(),
      kindDefaults: { fake: { subdir: 'fake', ext: 'fake' } },
    });

    expect(record).not.toHaveBeenCalled();
    expect(result.summary.recorded).toBe(0);
    expect(result.issues).toHaveLength(0);
  });

  it('collects validation errors and skips record', async () => {
    const record = vi.fn();
    const plugin: DeckbakePlugin = {
      name: 'recipe-fake',
      kind: 'fake',
      validate: () => ['payload is wrong'],
      record,
    };
    const config: DeckbakeConfig = { plugins: [makeDriver(), plugin] };

    const result = await runBuild(config, deckPath, {
      execute: true,
      logger: silentLogger(),
      kindDefaults: { fake: { subdir: 'fake', ext: 'fake' } },
    });

    expect(record).not.toHaveBeenCalled();
    expect(result.issues).toHaveLength(2);
    expect(result.issues[0]).toMatch(/payload is wrong/);
  });

  it('records an issue when no plugin matches the kind', async () => {
    const config: DeckbakeConfig = { plugins: [makeDriver()] };
    const result = await runBuild(config, deckPath, {
      execute: true,
      logger: silentLogger(),
      kindDefaults: { fake: { subdir: 'fake', ext: 'fake' } },
    });
    expect(result.issues).toHaveLength(2);
    expect(result.issues[0]).toMatch(/no plugin registered for kind 'fake'/);
  });

  it('invokes lifecycle hooks in order across plugins', async () => {
    const order: string[] = [];
    const trace = (name: string) => () => {
      order.push(name);
    };
    const driver: DeckbakePlugin = {
      name: 'a',
      configResolved: trace('a:configResolved'),
      buildStart(ctx) {
        order.push('a:buildStart');
        ctx.services.set('a:exec', {
          driver: 'a',
          name: 'exec',
          exec: async () => ({ stdout: '', stderr: '', exitCode: 0 }),
        });
      },
      buildEnd: trace('a:buildEnd'),
    };
    const recipe: DeckbakePlugin = {
      name: 'b',
      kind: 'fake',
      configResolved: trace('b:configResolved'),
      buildStart: trace('b:buildStart'),
      record: async () => ({ artifact: 'x', bytes: 0, durationMs: 1 }),
      buildEnd: trace('b:buildEnd'),
    };

    await runBuild({ plugins: [driver, recipe] }, deckPath, {
      execute: true,
      logger: silentLogger(),
      kindDefaults: { fake: { subdir: 'fake', ext: 'fake' } },
    });

    expect(order).toEqual([
      'a:configResolved',
      'b:configResolved',
      'a:buildStart',
      'b:buildStart',
      'a:buildEnd',
      'b:buildEnd',
    ]);
  });

  it('uses recipe.artifact when set', async () => {
    const seen: string[] = [];
    const plugin: DeckbakePlugin = {
      name: 'recipe-fake',
      kind: 'fake',
      record: async (ctx, recipe) => {
        seen.push(ctx.resolveArtifact(recipe));
        return { artifact: 'x', bytes: 0, durationMs: 1 };
      },
    };
    const config: DeckbakeConfig = { plugins: [makeDriver(), plugin] };
    await runBuild(config, deckPath, {
      execute: true,
      logger: silentLogger(),
      kindDefaults: { fake: { subdir: 'fake', ext: 'fake' } },
    });
    expect(seen[0]).toMatch(/slides\/public\/fake\/alpha\.fake$/);
    expect(seen[1]).toMatch(/slides\/public\/fake\/custom\.fake$/);
  });
});
