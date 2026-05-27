import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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
import { countVttCues, playwrightBdd } from './index.js';

type ExecMock = (
  cmd: readonly string[],
  opts?: { env?: Readonly<Record<string, string>> },
) => Promise<ExecResult>;

let workDir = '';

beforeEach(async () => {
  workDir = await mkdtemp(join(tmpdir(), 'deckbake-pw-'));
  await mkdir(join(workDir, 'recipes', 'steps'), { recursive: true });
  await writeFile(
    join(workDir, 'recipes', 'demo.feature'),
    '@demo\nFeature: demo\nScenario: x\n  Given y\n',
  );
  // Consumer's recipes/steps/package.json — required by the
  // configResolved hook (stage.ts copies it as the runtime package.json).
  await writeFile(
    join(workDir, 'recipes', 'steps', 'package.json'),
    JSON.stringify(
      {
        name: 'test-steps',
        private: true,
        dependencies: {
          '@cucumber/cucumber': '^11.0.0',
          '@playwright/test': '1.49.0',
          'playwright-bdd': '^8.5.1',
        },
      },
      null,
      2,
    ),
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
    publicDir: 'public',
    outDir: 'out',
    slides: [
      {
        index: 0,
        title: 'landing',
        hidden: false,
        recipe: { kind: 'playwright-bdd', options: {} },
        frontmatter: {},
      },
    ],
    headmatter: {},
  };
}

function setupRunnerMock(deck: Deck, expectedTag: string) {
  const services = createServiceRegistry();
  const outDir = join(workDir, '.deckbake', 'playwright-out');

  const execMock = vi.fn<ExecMock>(async (cmd, _opts) => {
    // Simulate the runner: tag is positional ($1).
    const tag = cmd[1] ?? expectedTag;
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
      runOptions: { execute: true, keepUp: false, failFast: false },
    }),
    deck.slides[0]!,
  );

  return { slideCtx, execMock, outDir };
}

describe('recipe-playwright-bdd / metadata + validate', () => {
  it('declares kind playwright-bdd', () => {
    expect(playwrightBdd().kind).toBe('playwright-bdd');
  });

  it('declares compose-overrides capability requirement', () => {
    expect(playwrightBdd().capabilities?.requires).toEqual([
      'compose-overrides',
    ]);
  });

  it('factory accepts no-arg invocation', () => {
    expect(() => playwrightBdd()).not.toThrow();
    expect(() => playwrightBdd({ via: 'compose:browser' })).not.toThrow();
  });

  it('requires exactly one of feature/gherkin', () => {
    const plugin = playwrightBdd();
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
    expect(issues?.[0]).toMatch(/exactly one of \{inline, file\}/);
  });

  it('rejects non-string env values', () => {
    const plugin = playwrightBdd();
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

  it('does not reject DECKBAKE_-prefixed env keys (prefix dropped in Phase 10)', () => {
    const plugin = playwrightBdd();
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
        env: { DECKBAKE_FUTURE: 'whatever' },
      },
    };
    const issues = plugin.validate?.(recipe, ctx) ?? [];
    expect(issues.some((i) => /reserved prefix/.test(i))).toBe(false);
  });

  it('flags a missing feature file in recipes/', () => {
    const plugin = playwrightBdd();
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

  it('passes when feature exists under recipes/', () => {
    const plugin = playwrightBdd();
    const deck = makeDeck();
    const ctx = createPipelineContext({
      deck,
      services: createServiceRegistry(),
      logger: createLogger(),
    });
    expect(
      plugin.validate?.(
        { kind: 'playwright-bdd', options: { feature: 'demo.feature' } },
        ctx,
      ),
    ).toEqual([]);

    // Canonical `file` resolves the same way as the `feature` alias.
    expect(
      plugin.validate?.(
        { kind: 'playwright-bdd', options: { file: 'demo.feature' } },
        ctx,
      ),
    ).toEqual([]);
  });
});

describe('recipe-playwright-bdd / configResolved', () => {
  it('stages the runner build context + compose override on execute=true', async () => {
    const deck = makeDeck();
    const ctx = createPipelineContext({
      deck,
      services: createServiceRegistry(),
      logger: createLogger(),
      runOptions: { execute: true, keepUp: false, failFast: false },
    });

    await playwrightBdd().configResolved?.(ctx);

    const buildCtxDir = join(workDir, '.deckbake', 'playwright-runner');
    expect(existsSync(join(buildCtxDir, 'Dockerfile'))).toBe(true);
    expect(existsSync(join(buildCtxDir, 'entrypoint.sh'))).toBe(true);
    expect(existsSync(join(buildCtxDir, 'playwright.config.ts'))).toBe(true);
    expect(existsSync(join(buildCtxDir, 'package.json'))).toBe(true);

    const overridePath = join(
      workDir,
      '.deckbake',
      'playwright-bdd.compose.yaml',
    );
    expect(existsSync(overridePath)).toBe(true);
    const yaml = await readFile(overridePath, 'utf8');
    expect(yaml).toMatch(/services:/);
    expect(yaml).toMatch(/playwright:/);
  });

  it('is a no-op in dry-run mode (execute=false)', async () => {
    const deck = makeDeck();
    const ctx = createPipelineContext({
      deck,
      services: createServiceRegistry(),
      logger: createLogger(),
      runOptions: { execute: false, keepUp: false, failFast: false },
    });

    await playwrightBdd().configResolved?.(ctx);

    expect(existsSync(join(workDir, '.deckbake', 'playwright-runner'))).toBe(
      false,
    );
    expect(
      existsSync(join(workDir, '.deckbake', 'playwright-bdd.compose.yaml')),
    ).toBe(false);
  });

  it('uses the via:-derived service name in the compose override', async () => {
    const deck = makeDeck();
    const ctx = createPipelineContext({
      deck,
      services: createServiceRegistry(),
      logger: createLogger(),
      runOptions: { execute: true, keepUp: false, failFast: false },
    });

    await playwrightBdd({ via: 'compose:my-browser' }).configResolved?.(ctx);

    const overridePath = join(
      workDir,
      '.deckbake',
      'playwright-bdd.compose.yaml',
    );
    const yaml = await readFile(overridePath, 'utf8');
    expect(yaml).toMatch(/^ {2}my-browser:/m);
    expect(yaml).not.toMatch(/^ {2}playwright:/m);
  });
});

describe('recipe-playwright-bdd / record', () => {
  it("exec's the entrypoint with the tag as a positional arg", async () => {
    const deck = makeDeck();
    const { slideCtx, execMock } = setupRunnerMock(deck, 'demo');

    const plugin = playwrightBdd();
    const result = await plugin.record!(slideCtx, {
      kind: 'playwright-bdd',
      options: { feature: 'demo.feature' },
    });

    expect(execMock).toHaveBeenCalledTimes(1);
    const [cmd, opts] = execMock.mock.calls[0]!;
    expect(cmd).toEqual(['/entrypoint.sh', 'demo']);
    // No DECKBAKE_* env transport in Phase 10 — env is only for consumer
    // recipe.env passthrough, which is empty here.
    expect(opts?.env).toBeUndefined();

    // Webm copies into <publicDir>/deckbake/<slug>.webm.
    expect(result.artifact).toMatch(
      /(^|[/\\])public[/\\]deckbake[/\\]landing\.webm$/,
    );
    const absArtifact = resolve(process.cwd(), result.artifact);
    expect(existsSync(absArtifact)).toBe(true);
    expect(existsSync(absArtifact.replace(/\.webm$/, '.chapters.vtt'))).toBe(
      true,
    );
    await rm(absArtifact, { force: true });
    await rm(absArtifact.replace(/\.webm$/, '.chapters.vtt'), { force: true });
  });

  it('passes recipe.env: verbatim to ctx.exec — no DECKBAKE_* added', async () => {
    const deck = makeDeck();
    const { slideCtx, execMock } = setupRunnerMock(deck, 'demo');

    await playwrightBdd().record!(slideCtx, {
      kind: 'playwright-bdd',
      options: {
        feature: 'demo.feature',
        env: { TENANT: 'foo', BASE_URL: 'http://web' },
      },
    });

    const [, opts] = execMock.mock.calls[0]!;
    expect(opts?.env).toEqual({ TENANT: 'foo', BASE_URL: 'http://web' });

    const absArtifact = resolve(process.cwd(), 'public/deckbake/landing.webm');
    await rm(absArtifact, { force: true });
    await rm(absArtifact.replace(/\.webm$/, '.chapters.vtt'), { force: true });
  });

  it('passes plugin-level env to ctx.exec when no recipe.env set', async () => {
    const deck = makeDeck();
    const { slideCtx, execMock } = setupRunnerMock(deck, 'demo');

    await playwrightBdd({
      env: { MPLEO_SA_PASSWORD: 'shhh' },
    }).record!(slideCtx, {
      kind: 'playwright-bdd',
      options: { feature: 'demo.feature' },
    });

    const [, opts] = execMock.mock.calls[0]!;
    expect(opts?.env).toEqual({ MPLEO_SA_PASSWORD: 'shhh' });

    const absArtifact = resolve(process.cwd(), 'public/deckbake/landing.webm');
    await rm(absArtifact, { force: true });
    await rm(absArtifact.replace(/\.webm$/, '.chapters.vtt'), { force: true });
  });

  it('merges plugin-level env with recipe.env (different keys)', async () => {
    const deck = makeDeck();
    const { slideCtx, execMock } = setupRunnerMock(deck, 'demo');

    await playwrightBdd({
      env: { MPLEO_SA_PASSWORD: 'shhh' },
    }).record!(slideCtx, {
      kind: 'playwright-bdd',
      options: {
        feature: 'demo.feature',
        env: { TENANT: 'foo' },
      },
    });

    const [, opts] = execMock.mock.calls[0]!;
    expect(opts?.env).toEqual({ MPLEO_SA_PASSWORD: 'shhh', TENANT: 'foo' });

    const absArtifact = resolve(process.cwd(), 'public/deckbake/landing.webm');
    await rm(absArtifact, { force: true });
    await rm(absArtifact.replace(/\.webm$/, '.chapters.vtt'), { force: true });
  });

  it('recipe.env overrides plugin-level env for the same key', async () => {
    const deck = makeDeck();
    const { slideCtx, execMock } = setupRunnerMock(deck, 'demo');

    await playwrightBdd({
      env: { TENANT: 'plugin-default' },
    }).record!(slideCtx, {
      kind: 'playwright-bdd',
      options: {
        feature: 'demo.feature',
        env: { TENANT: 'recipe-wins' },
      },
    });

    const [, opts] = execMock.mock.calls[0]!;
    expect(opts?.env).toEqual({ TENANT: 'recipe-wins' });

    const absArtifact = resolve(process.cwd(), 'public/deckbake/landing.webm');
    await rm(absArtifact, { force: true });
    await rm(absArtifact.replace(/\.webm$/, '.chapters.vtt'), { force: true });
  });

  it('writes a synth feature for inline gherkin under recipes/.synth/ and cleans it up', async () => {
    const deck = makeDeck();
    const { slideCtx, execMock } = setupRunnerMock(deck, 'synth');

    let synthExistedDuringExec = false;
    const synthPath = join(workDir, 'recipes', '.synth', 'synth.feature');
    execMock.mockImplementationOnce(async (cmd) => {
      synthExistedDuringExec = existsSync(synthPath);
      const tag = cmd[1] ?? 'synth';
      const outDir = join(workDir, '.deckbake', 'playwright-out');
      await mkdir(outDir, { recursive: true });
      await writeFile(join(outDir, `${tag}.webm`), 'fake');
      return { stdout: '', stderr: '', exitCode: 0 };
    });

    await playwrightBdd().record!(slideCtx, {
      kind: 'playwright-bdd',
      options: {
        gherkin: 'Feature: x\nScenario: y\n  Given z',
        tag: 'synth',
      },
    });

    expect(synthExistedDuringExec).toBe(true);
    expect(existsSync(synthPath)).toBe(false);

    const absArtifact = resolve(process.cwd(), 'public/deckbake/landing.webm');
    await rm(absArtifact, { force: true });
  });

  it('writes a synth feature for the canonical `inline:` key', async () => {
    const deck = makeDeck();
    const { slideCtx, execMock } = setupRunnerMock(deck, 'synth');

    let synthExistedDuringExec = false;
    const synthPath = join(workDir, 'recipes', '.synth', 'synth.feature');
    execMock.mockImplementationOnce(async (cmd) => {
      synthExistedDuringExec = existsSync(synthPath);
      const tag = cmd[1] ?? 'synth';
      const outDir = join(workDir, '.deckbake', 'playwright-out');
      await mkdir(outDir, { recursive: true });
      await writeFile(join(outDir, `${tag}.webm`), 'fake');
      return { stdout: '', stderr: '', exitCode: 0 };
    });

    await playwrightBdd().record!(slideCtx, {
      kind: 'playwright-bdd',
      options: {
        inline: 'Feature: x\nScenario: y\n  Given z',
        tag: 'synth',
      },
    });

    expect(synthExistedDuringExec).toBe(true);
    expect(existsSync(synthPath)).toBe(false);

    const absArtifact = resolve(process.cwd(), 'public/deckbake/landing.webm');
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
        runOptions: { execute: true, keepUp: false, failFast: false },
      }),
      deck.slides[0]!,
    );

    await expect(
      playwrightBdd().record!(slideCtx, {
        kind: 'playwright-bdd',
        options: { feature: 'demo.feature' },
      }),
    ).rejects.toThrow(/runner produced no demo\.webm/);
  });
});

describe('countVttCues', () => {
  it('returns 0 for an empty file', () => {
    expect(countVttCues('')).toBe(0);
  });

  it('returns 0 for a WEBVTT header with no cues', () => {
    expect(countVttCues('WEBVTT\n')).toBe(0);
  });

  it('counts cues with HH:MM:SS.mmm timecodes', () => {
    const vtt = [
      'WEBVTT',
      '',
      '00:00:00.000 --> 00:00:03.500',
      'Chapter one',
      '',
      '00:00:03.500 --> 00:00:09.250',
      'Chapter two',
      '',
      '00:00:09.250 --> 00:00:12.000',
      'Chapter three',
      '',
    ].join('\n');
    expect(countVttCues(vtt)).toBe(3);
  });

  it('ignores blocks without a timecode line', () => {
    const vtt = [
      'WEBVTT',
      '',
      'NOTE this is a note block',
      '',
      '00:00:01.000 --> 00:00:02.000',
      'Real cue',
      '',
      'NOTE another note',
      '',
    ].join('\n');
    expect(countVttCues(vtt)).toBe(1);
  });

  it('tolerates CRLF line endings', () => {
    const vtt = [
      'WEBVTT',
      '',
      '00:00:00.000 --> 00:00:01.000',
      'one',
      '',
      '00:00:01.000 --> 00:00:02.000',
      'two',
      '',
    ].join('\r\n');
    expect(countVttCues(vtt)).toBe(2);
  });
});

describe('recipe-playwright-bdd / chapter count vs slide `clicks:`', () => {
  function makeDeckWith(frontmatter: Readonly<Record<string, unknown>>): Deck {
    const deck = makeDeck();
    return {
      ...deck,
      slides: [{ ...deck.slides[0]!, frontmatter }],
    };
  }

  function setupWithCues(
    deck: Deck,
    cueCount: number,
    warn: (msg: string) => void,
  ) {
    const services = createServiceRegistry();
    const outDir = join(workDir, '.deckbake', 'playwright-out');
    const cueLines: string[] = ['WEBVTT', ''];
    for (let i = 0; i < cueCount; i++) {
      const start = `00:00:0${i}.000`;
      const end = `00:00:0${i + 1}.000`;
      cueLines.push(`${start} --> ${end}`, `Chapter ${i + 1}`, '');
    }
    const vtt = cueLines.join('\n');
    services.set('compose:playwright', {
      driver: 'compose',
      name: 'playwright',
      exec: vi.fn<ExecMock>(async (cmd) => {
        const tag = cmd[1] ?? 'demo';
        await mkdir(outDir, { recursive: true });
        await writeFile(join(outDir, `${tag}.webm`), 'fake');
        if (cueCount > 0) {
          await writeFile(join(outDir, `${tag}.chapters.vtt`), vtt);
        }
        return { stdout: '', stderr: '', exitCode: 0 };
      }),
    });
    const logger = { ...createLogger(), warn };
    const slideCtx = withSlide(
      createPipelineContext({
        deck,
        services,
        logger,
        runOptions: { execute: true, keepUp: false, failFast: false },
      }),
      deck.slides[0]!,
    );
    return { slideCtx };
  }

  async function cleanupArtifacts() {
    const absArtifact = resolve(process.cwd(), 'public/deckbake/landing.webm');
    await rm(absArtifact, { force: true });
    await rm(absArtifact.replace(/\.webm$/, '.chapters.vtt'), { force: true });
  }

  it('does not warn when there are no chapter cues', async () => {
    const deck = makeDeckWith({});
    const warn = vi.fn<(msg: string) => void>();
    const { slideCtx } = setupWithCues(deck, 0, warn);
    await playwrightBdd().record!(slideCtx, {
      kind: 'playwright-bdd',
      options: { feature: 'demo.feature' },
    });
    expect(warn).not.toHaveBeenCalled();
    await cleanupArtifacts();
  });

  it('warns when cues exist but `clicks:` is missing on the slide', async () => {
    const deck = makeDeckWith({});
    const warn = vi.fn<(msg: string) => void>();
    const { slideCtx } = setupWithCues(deck, 3, warn);
    await playwrightBdd().record!(slideCtx, {
      kind: 'playwright-bdd',
      options: { feature: 'demo.feature' },
    });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toMatch(
      /3 chapter cue\(s\).*`clicks:` is not set/,
    );
    await cleanupArtifacts();
  });

  it('warns when `clicks:` does not match the cue count', async () => {
    const deck = makeDeckWith({ clicks: 2 });
    const warn = vi.fn<(msg: string) => void>();
    const { slideCtx } = setupWithCues(deck, 3, warn);
    await playwrightBdd().record!(slideCtx, {
      kind: 'playwright-bdd',
      options: { feature: 'demo.feature' },
    });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toMatch(
      /3 chapter cue\(s\).*slide declares `clicks: 2`/,
    );
    await cleanupArtifacts();
  });

  it('is silent when `clicks:` matches the cue count', async () => {
    const deck = makeDeckWith({ clicks: 3 });
    const warn = vi.fn<(msg: string) => void>();
    const { slideCtx } = setupWithCues(deck, 3, warn);
    await playwrightBdd().record!(slideCtx, {
      kind: 'playwright-bdd',
      options: { feature: 'demo.feature' },
    });
    expect(warn).not.toHaveBeenCalled();
    await cleanupArtifacts();
  });
});
