import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  createLogger,
  createPipelineContext,
  createServiceRegistry,
  type Deck,
  type ExecResult,
  type Recipe,
  withSlide,
} from '@deckbake/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { playwrightBdd } from './index.js';

type ExecMock = (
  cmd: readonly string[],
  opts?: { env?: Readonly<Record<string, string>> },
) => Promise<ExecResult>;

let workDir = '';

beforeEach(async () => {
  workDir = await mkdtemp(join(tmpdir(), 'deckbake-pw-'));
  await mkdir(join(workDir, 'features'), { recursive: true });
  await mkdir(join(workDir, 'steps'), { recursive: true });
  await writeFile(
    join(workDir, 'features', 'demo.feature'),
    '@demo\nFeature: demo\nScenario: x\n  Given y\n',
  );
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
    slides: [
      {
        index: 0,
        title: 'landing',
        hidden: false,
        recipe: { kind: 'playwright-bdd', options: {} },
      },
    ],
    headmatter: {},
  };
}

function setupRunnerMock(deck: Deck, expectedTag: string) {
  const services = createServiceRegistry();
  const outDir = join(workDir, '.deckbake', 'playwright-out');

  const execMock = vi.fn<ExecMock>(async (_cmd, opts) => {
    // Simulate the runner: write <tag>.webm + sidecars to OUT_DIR.
    const tag = opts?.env?.['DECKBAKE_TAG'] ?? expectedTag;
    await mkdir(outDir, { recursive: true });
    await writeFile(join(outDir, `${tag}.webm`), 'fake-webm-bytes');
    await writeFile(join(outDir, `${tag}.chapters.vtt`), 'WEBVTT\n');
    return { stdout: '', stderr: '', exitCode: 0 };
  });

  services.set('compose:playwright', {
    driver: 'compose',
    name: 'playwright',
    exec: execMock,
  });

  const slideCtx = withSlide(
    createPipelineContext({
      deck,
      services,
      logger: createLogger(),
      runOptions: { execute: true, keepUp: false },
    }),
    deck.slides[0]!,
  );

  return { slideCtx, execMock, outDir };
}

describe('recipe-playwright-bdd / validate', () => {
  it('declares kind playwright-bdd', () => {
    expect(playwrightBdd({ via: 'compose:playwright' }).kind).toBe(
      'playwright-bdd',
    );
  });

  it('requires exactly one of feature/gherkin', () => {
    const plugin = playwrightBdd({ via: 'compose:playwright' });
    const deck = makeDeck();
    const ctx = createPipelineContext({
      deck,
      services: createServiceRegistry(),
      logger: createLogger(),
    });
    const issues = plugin.validate?.(
      { kind: 'playwright-bdd', options: {} },
      ctx,
    );
    expect(issues?.[0]).toMatch(/exactly one of \{feature, gherkin\}/);
  });

  it('rejects DECKBAKE_-prefixed env keys', () => {
    const plugin = playwrightBdd({ via: 'compose:playwright' });
    const deck = makeDeck();
    const ctx = createPipelineContext({
      deck,
      services: createServiceRegistry(),
      logger: createLogger(),
    });
    const recipe: Recipe = {
      kind: 'playwright-bdd',
      options: {
        feature: 'demo.feature',
        env: { DECKBAKE_OUT_DIR: '/oops' },
      },
    };
    const issues = plugin.validate?.(recipe, ctx) ?? [];
    expect(issues.some((i) => /reserved prefix/.test(i))).toBe(true);
  });

  it('rejects non-string env values', () => {
    const plugin = playwrightBdd({ via: 'compose:playwright' });
    const deck = makeDeck();
    const ctx = createPipelineContext({
      deck,
      services: createServiceRegistry(),
      logger: createLogger(),
    });
    const recipe: Recipe = {
      kind: 'playwright-bdd',
      options: {
        feature: 'demo.feature',
        env: { PORT: 8080 },
      },
    };
    const issues = plugin.validate?.(recipe, ctx) ?? [];
    expect(issues.some((i) => /env\.PORT: expected a string/.test(i))).toBe(
      true,
    );
  });

  it('flags a missing feature file', () => {
    const plugin = playwrightBdd({ via: 'compose:playwright' });
    const deck = makeDeck();
    const ctx = createPipelineContext({
      deck,
      services: createServiceRegistry(),
      logger: createLogger(),
    });
    const issues =
      plugin.validate?.(
        { kind: 'playwright-bdd', options: { feature: 'nope.feature' } },
        ctx,
      ) ?? [];
    expect(issues[0]).toMatch(/file not found/);
  });

  it('passes when feature + steps exist', () => {
    const plugin = playwrightBdd({ via: 'compose:playwright' });
    const deck = makeDeck();
    const ctx = createPipelineContext({
      deck,
      services: createServiceRegistry(),
      logger: createLogger(),
    });
    const issues = plugin.validate?.(
      { kind: 'playwright-bdd', options: { feature: 'demo.feature' } },
      ctx,
    );
    expect(issues).toEqual([]);
  });
});

describe('recipe-playwright-bdd / record', () => {
  it("exec's runner with DECKBAKE_* env and renames the webm", async () => {
    const deck = makeDeck();
    const { slideCtx, execMock } = setupRunnerMock(deck, 'demo');

    const plugin = playwrightBdd({ via: 'compose:playwright' });
    const result = await plugin.record!(slideCtx, {
      kind: 'playwright-bdd',
      options: { feature: 'demo.feature' },
    });

    expect(execMock).toHaveBeenCalledTimes(1);
    const [, opts] = execMock.mock.calls[0]!;
    expect(opts?.env).toMatchObject({
      DECKBAKE_TAG: 'demo',
      DECKBAKE_OUT_DIR: expect.stringContaining('playwright-out'),
      DECKBAKE_FEATURES_DIR: expect.stringContaining('features'),
      DECKBAKE_STEPS_DIR: expect.stringContaining('steps'),
    });

    // The runner writes `<tag>.webm` (tag = 'demo' from feature filename);
    // the plugin copies it to `<slide-slug>.webm` ('landing' from title).
    // Tag and artifact filename are deliberately decoupled.
    expect(result.artifact).toMatch(
      /slides[/\\]public[/\\]deckbake[/\\]landing\.webm$/,
    );
    const absArtifact = resolve(process.cwd(), result.artifact);
    expect(existsSync(absArtifact)).toBe(true);
    expect(existsSync(absArtifact.replace(/\.webm$/, '.chapters.vtt'))).toBe(
      true,
    );
    await rm(absArtifact, { force: true });
    await rm(absArtifact.replace(/\.webm$/, '.chapters.vtt'), { force: true });
  });

  it('passes recipe.env: through to the runner verbatim', async () => {
    const deck = makeDeck();
    const { slideCtx, execMock } = setupRunnerMock(deck, 'demo');

    const plugin = playwrightBdd({ via: 'compose:playwright' });
    await plugin.record!(slideCtx, {
      kind: 'playwright-bdd',
      options: {
        feature: 'demo.feature',
        env: { TENANT: 'foo', STORAGE_STATE: '/shared/a.json' },
      },
    });

    const [, opts] = execMock.mock.calls[0]!;
    expect(opts?.env?.['TENANT']).toBe('foo');
    expect(opts?.env?.['STORAGE_STATE']).toBe('/shared/a.json');
    // Plugin-owned vars are still present.
    expect(opts?.env?.['DECKBAKE_TAG']).toBe('demo');

    // Clean up artifacts (named by slide slug, not by tag).
    const absArtifact = resolve(
      process.cwd(),
      'slides/public/deckbake/landing.webm',
    );
    await rm(absArtifact, { force: true });
    await rm(absArtifact.replace(/\.webm$/, '.chapters.vtt'), { force: true });
  });

  it('writes a synth feature for inline gherkin and cleans it up', async () => {
    const deck = makeDeck();
    const { slideCtx, execMock } = setupRunnerMock(deck, 'synth');

    // Capture the synth file's existence at exec time.
    let synthExistedDuringExec = false;
    const synthPath = join(workDir, 'features', '.synth', 'synth.feature');
    execMock.mockImplementationOnce(async (_cmd, opts) => {
      synthExistedDuringExec = existsSync(synthPath);
      const tag = opts?.env?.['DECKBAKE_TAG'] ?? 'synth';
      const { mkdir } = await import('node:fs/promises');
      const outDir = join(workDir, '.deckbake', 'playwright-out');
      await mkdir(outDir, { recursive: true });
      await writeFile(join(outDir, `${tag}.webm`), 'fake');
      return { stdout: '', stderr: '', exitCode: 0 };
    });

    const plugin = playwrightBdd({ via: 'compose:playwright' });
    await plugin.record!(slideCtx, {
      kind: 'playwright-bdd',
      options: {
        gherkin: 'Feature: x\nScenario: y\n  Given z',
        tag: 'synth',
      },
    });

    expect(synthExistedDuringExec).toBe(true);
    expect(existsSync(synthPath)).toBe(false);

    // Artifact lands under the slide slug 'landing', regardless of tag.
    const absArtifact = resolve(
      process.cwd(),
      'slides/public/deckbake/landing.webm',
    );
    await rm(absArtifact, { force: true });
  });

  it('throws when the runner produces no webm', async () => {
    const deck = makeDeck();
    const services = createServiceRegistry();
    services.set('compose:playwright', {
      driver: 'compose',
      name: 'playwright',
      exec: async () => ({ stdout: '', stderr: '', exitCode: 0 }),
    });
    const slideCtx = withSlide(
      createPipelineContext({
        deck,
        services,
        logger: createLogger(),
        runOptions: { execute: true, keepUp: false },
      }),
      deck.slides[0]!,
    );

    const plugin = playwrightBdd({ via: 'compose:playwright' });
    await expect(
      plugin.record!(slideCtx, {
        kind: 'playwright-bdd',
        options: { feature: 'demo.feature' },
      }),
    ).rejects.toThrow(/runner produced no demo\.webm/);
  });

  it('honours {host, container} pairs for outDir/featuresDir/stepsDir', async () => {
    const deck = makeDeck();
    const { slideCtx, execMock } = setupRunnerMock(deck, 'demo');

    const plugin = playwrightBdd({
      via: 'compose:playwright',
      featuresDir: { host: 'features', container: '/work/features' },
      stepsDir: { host: 'steps', container: '/work/steps' },
      outDir: {
        host: '.deckbake/playwright-out',
        container: '/out',
      },
    });
    await plugin.record!(slideCtx, {
      kind: 'playwright-bdd',
      options: { feature: 'demo.feature' },
    });

    const [, opts] = execMock.mock.calls[0]!;
    expect(opts?.env?.['DECKBAKE_OUT_DIR']).toBe('/out');
    expect(opts?.env?.['DECKBAKE_FEATURES_DIR']).toBe('/work/features');
    expect(opts?.env?.['DECKBAKE_STEPS_DIR']).toBe('/work/steps');

    const absArtifact = resolve(
      process.cwd(),
      'slides/public/deckbake/landing.webm',
    );
    await rm(absArtifact, { force: true });
    await rm(absArtifact.replace(/\.webm$/, '.chapters.vtt'), { force: true });
  });
});
