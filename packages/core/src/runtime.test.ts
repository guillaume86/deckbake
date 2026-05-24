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
  return {
    step: vi.fn(),
    info: vi.fn(),
    success: vi.fn(),
    notice: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    section: vi.fn(),
    startTask: vi.fn(() => ({
      update: vi.fn(),
      detail: vi.fn(),
      succeed: vi.fn(),
      fail: vi.fn(),
    })),
  };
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

  it('fail-fast: stops after the first record() throw on a 2-slide deck', async () => {
    let call = 0;
    const plugin: DeckbakePlugin = {
      name: 'recipe-fake',
      kind: 'fake',
      record: async () => {
        call += 1;
        if (call === 1) return { artifact: 'a.fake', bytes: 0, durationMs: 1 };
        throw new Error('boom');
      },
    };
    const config: DeckbakeConfig = { plugins: [makeDriver(), plugin] };

    const result = await runBuild(config, deckPath, {
      execute: true,
      failFast: true,
      logger: silentLogger(),
    });

    // Two-slide deck, slide 2 is the failure — no remaining slides
    // to mark skipped. The 3-slide test below exercises the
    // downstream-skipped path.
    expect(result.summary.recorded).toBe(1);
    expect(result.summary.failed).toBe(1);
    expect(result.timings).toHaveLength(2);
    expect(result.timings[0]?.status).toBe('ok');
    expect(result.timings[1]?.status).toBe('failed');
  });

  it('fail-fast: marks downstream slides as skipped when a middle slide throws', async () => {
    // Three-slide deck where slide 2 throws — slide 3's record must
    // never be called, and its timing entry must come back as 'skipped'.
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
---

# Beta

---
title: gamma
recipe:
  fake:
    payload: c
---

# Gamma
`,
      'utf8',
    );

    const record = vi.fn(async (_ctx, recipe) => {
      if ((recipe.options as { payload: string }).payload === 'b') {
        throw new Error('boom');
      }
      return { artifact: 'x.fake', bytes: 0, durationMs: 1 };
    });
    const plugin: DeckbakePlugin = {
      name: 'recipe-fake',
      kind: 'fake',
      record,
    };
    const config: DeckbakeConfig = { plugins: [makeDriver(), plugin] };

    const result = await runBuild(config, deckPath, {
      execute: true,
      failFast: true,
      logger: silentLogger(),
    });

    expect(record).toHaveBeenCalledTimes(2); // slide 3 never invoked
    expect(result.summary.recorded).toBe(1); // slide 1
    expect(result.summary.failed).toBe(1); // slide 2
    expect(result.summary.skipped).toBe(1); // slide 3
    expect(result.timings.map((t) => t.status)).toEqual([
      'ok',
      'failed',
      'skipped',
    ]);
    expect(result.summary.perKind.fake?.skipped).toBe(1);
  });

  it('no fail-fast (default): runs every slide even after a record() throw', async () => {
    const record = vi.fn(async (_ctx, recipe) => {
      if ((recipe.options as { payload: string }).payload === 'a') {
        throw new Error('boom');
      }
      return { artifact: 'x.fake', bytes: 0, durationMs: 1 };
    });
    const plugin: DeckbakePlugin = {
      name: 'recipe-fake',
      kind: 'fake',
      record,
    };
    const config: DeckbakeConfig = { plugins: [makeDriver(), plugin] };

    const result = await runBuild(config, deckPath, {
      execute: true,
      // failFast not passed — guard against silently flipping the default.
      logger: silentLogger(),
    });

    expect(record).toHaveBeenCalledTimes(2);
    expect(result.summary.failed).toBe(1);
    expect(result.summary.recorded).toBe(1);
    expect(result.summary.skipped).toBe(0);
    expect(result.timings.map((t) => t.status)).toEqual(['failed', 'ok']);
  });

  it('uses recipe.artifact when set', async () => {
    const seen: string[] = [];
    const plugin: DeckbakePlugin = {
      name: 'recipe-fake',
      kind: 'fake',
      record: async (ctx, recipe) => {
        seen.push(ctx.resolveArtifact(recipe, { subdir: 'fake', ext: 'fake' }));
        return { artifact: 'x', bytes: 0, durationMs: 1 };
      },
    };
    const config: DeckbakeConfig = { plugins: [makeDriver(), plugin] };
    await runBuild(config, deckPath, {
      execute: true,
      logger: silentLogger(),
    });
    expect(seen[0]).toMatch(/(?:^|[/\\])public\/fake\/alpha\.fake$/);
    expect(seen[1]).toMatch(/(?:^|[/\\])public\/fake\/custom\.fake$/);
  });
});
