import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createLogger,
  createPipelineContext,
  createServiceRegistry,
  type Deck,
  type InteractiveShellOptions,
  type InteractiveShellSpec,
  type Recipe,
  type ServiceHandle,
  type Slide,
  type WriteTextOptions,
  type WrittenText,
  withSlide,
} from '@deckbake/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { runTapeMock } = vi.hoisted(() => ({
  runTapeMock: vi.fn(),
}));
vi.mock('@deckbake/cast-recorder', () => ({ runTape: runTapeMock }));

const { asciinema } = await import('./index.js');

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
  });
}

describe('recipe-asciinema', () => {
  it('declares kind asciinema', () => {
    const plugin = asciinema({ via: 'local:host' });
    expect(plugin.kind).toBe('asciinema');
  });

  it('validate flags when neither file nor inline is set', () => {
    const plugin = asciinema({ via: 'local:host' });
    const recipe: Recipe = { kind: 'asciinema', options: {} };
    const issues = plugin.validate?.(recipe, makeCtx(makeDeck())) ?? [];
    expect(issues[0]).toMatch(/exactly one of \{inline, file\}/);
  });

  it('validate flags when both tape and inline are set', () => {
    const plugin = asciinema({ via: 'local:host' });
    const recipe: Recipe = {
      kind: 'asciinema',
      options: { tape: 'hello.sh', inline: 'echo hi' },
    };
    const issues = plugin.validate?.(recipe, makeCtx(makeDeck())) ?? [];
    expect(issues[0]).toMatch(/exactly one of \{inline, file\}/);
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
    const recipesDir = join(workDir, 'recipes');
    await rm(recipesDir, { recursive: true, force: true });
    const { mkdir } = await import('node:fs/promises');
    await mkdir(recipesDir, { recursive: true });
    await writeFile(join(recipesDir, 'hello.sh'), '#!/bin/bash\necho hi\n');

    const plugin = asciinema({ via: 'local:host' });
    const tapeRecipe: Recipe = {
      kind: 'asciinema',
      options: { tape: 'hello.sh' },
    };
    expect(plugin.validate?.(tapeRecipe, makeCtx(deck)) ?? []).toEqual([]);

    // Canonical `file` resolves the same way as the `tape` alias.
    const fileRecipe: Recipe = {
      kind: 'asciinema',
      options: { file: 'hello.sh' },
    };
    expect(plugin.validate?.(fileRecipe, makeCtx(deck)) ?? []).toEqual([]);
  });

  it('validate passes when inline content is set', () => {
    const plugin = asciinema({ via: 'local:host' });
    const recipe: Recipe = {
      kind: 'asciinema',
      options: { inline: 'echo hi\n#$ wait 200\n' },
    };
    const issues = plugin.validate?.(recipe, makeCtx(makeDeck())) ?? [];
    expect(issues).toEqual([]);
  });
});

describe('recipe-asciinema — record() shell handoff', () => {
  beforeEach(() => {
    runTapeMock.mockReset();
    runTapeMock.mockResolvedValue({
      castPath: 'unused',
      bytes: 42,
      durationMs: 5,
      exitCode: 0,
      markerCount: 0,
    });
  });

  function makeSlide(): Slide {
    return {
      index: 1,
      title: 'demo',
      hidden: false,
      recipe: { kind: 'asciinema', options: {}, artifact: 'demo.cast' },
      frontmatter: {},
    };
  }

  function makeMockService(): {
    handle: ServiceHandle;
    writeTextMock: ReturnType<typeof vi.fn>;
    interactiveShellMock: ReturnType<typeof vi.fn>;
    cleanupMock: ReturnType<typeof vi.fn>;
  } {
    const cleanupMock = vi.fn().mockResolvedValue(undefined);
    const writtenText: WrittenText = {
      path: '/tmp/deckbake-fake.bashrc',
      cleanup: cleanupMock,
    };
    const writeTextMock = vi
      .fn<(content: string, opts?: WriteTextOptions) => Promise<WrittenText>>()
      .mockResolvedValue(writtenText);
    const interactiveShellMock = vi
      .fn<(opts: InteractiveShellOptions) => InteractiveShellSpec>()
      .mockImplementation((opts) => ({
        cmd: ['docker', 'compose', 'exec', '-it', 'recorder', ...opts.args],
        // Pretend env was baked into cmd as -e flags (compose-style).
      }));
    const handle: ServiceHandle = {
      driver: 'compose',
      name: 'recorder',
      interactiveShell: interactiveShellMock,
      writeText: writeTextMock,
    };
    return { handle, writeTextMock, interactiveShellMock, cleanupMock };
  }

  it('writes BASH_RCFILE through writeText, threads --rcfile into shell args, and runs cleanup', async () => {
    const { handle, writeTextMock, interactiveShellMock, cleanupMock } =
      makeMockService();
    const deck = makeDeck();
    const services = createServiceRegistry();
    services.set('compose:recorder', handle);
    const baseCtx = createPipelineContext({
      deck,
      services,
      logger: createLogger(),
    });
    const ctx = withSlide(baseCtx, makeSlide());

    const plugin = asciinema({ via: 'compose:recorder' });
    const recipe: Recipe = {
      kind: 'asciinema',
      artifact: 'demo.cast',
      options: { inline: 'echo hi\n' },
    };

    await plugin.record?.(ctx, recipe);

    // The rcfile content is the bash protocol bootstrap — leading-\n PS1,
    // HISTFILE=/dev/null, PROMPT_COMMAND unset. We assert on the
    // invariants, not byte-for-byte, so future edits to the rcfile don't
    // break the test.
    expect(writeTextMock).toHaveBeenCalledTimes(1);
    const [rcContent, rcOpts] = writeTextMock.mock.calls[0]!;
    expect(rcOpts).toEqual({ suffix: '.bashrc' });
    expect(rcContent).toMatch(/PS1=/);
    expect(rcContent).toMatch(/HISTFILE=\/dev\/null/);
    expect(rcContent).toMatch(/unset PROMPT_COMMAND/);

    expect(interactiveShellMock).toHaveBeenCalledTimes(1);
    const shellCall = interactiveShellMock.mock.calls[0]![0];
    // protocol env keys must arrive on the exec call (compose translates
    // these into `-e K=V`; local threads them onto the host PTY).
    expect(shellCall.env).toMatchObject({
      TERM: 'xterm-256color',
      COLORTERM: 'truecolor',
      PAGER: 'cat',
      GIT_PAGER: 'cat',
      LESS: 'FRX',
    });
    expect(shellCall.args).toEqual([
      'bash',
      '--rcfile',
      '/tmp/deckbake-fake.bashrc',
    ]);

    // cleanup must run even on the happy path.
    expect(cleanupMock).toHaveBeenCalledTimes(1);
  });

  it('skips the rcfile path when shell is not bash (env-only contract)', async () => {
    const { handle, writeTextMock, interactiveShellMock, cleanupMock } =
      makeMockService();
    const deck = makeDeck();
    const services = createServiceRegistry();
    services.set('compose:recorder', handle);
    const baseCtx = createPipelineContext({
      deck,
      services,
      logger: createLogger(),
    });
    const ctx = withSlide(baseCtx, makeSlide());

    const plugin = asciinema({ via: 'compose:recorder', shell: 'zsh' });
    const recipe: Recipe = {
      kind: 'asciinema',
      artifact: 'demo.cast',
      options: { inline: 'echo hi\n' },
    };
    await plugin.record?.(ctx, recipe);

    expect(writeTextMock).not.toHaveBeenCalled();
    expect(cleanupMock).not.toHaveBeenCalled();
    expect(interactiveShellMock.mock.calls[0]![0].args).toEqual(['zsh']);
  });

  it('still runs rcfile cleanup when the tape shell exits non-zero', async () => {
    runTapeMock.mockResolvedValueOnce({
      castPath: 'unused',
      bytes: 0,
      durationMs: 1,
      exitCode: 1,
      markerCount: 0,
    });
    const { handle, cleanupMock } = makeMockService();
    const deck = makeDeck();
    const services = createServiceRegistry();
    services.set('compose:recorder', handle);
    const baseCtx = createPipelineContext({
      deck,
      services,
      logger: createLogger(),
    });
    const ctx = withSlide(baseCtx, makeSlide());

    const plugin = asciinema({ via: 'compose:recorder' });
    const recipe: Recipe = {
      kind: 'asciinema',
      artifact: 'demo.cast',
      options: { inline: 'echo hi\n' },
    };
    await expect(plugin.record?.(ctx, recipe)).rejects.toThrow(
      /tape shell exited 1/,
    );
    expect(cleanupMock).toHaveBeenCalledTimes(1);
  });

  describe('marker count vs slide `clicks:`', () => {
    function setup(
      markerCount: number,
      slideFrontmatter: Readonly<Record<string, unknown>>,
    ) {
      runTapeMock.mockResolvedValueOnce({
        castPath: 'unused',
        bytes: 0,
        durationMs: 1,
        exitCode: 0,
        markerCount,
      });
      const { handle } = makeMockService();
      const deck = makeDeck();
      const services = createServiceRegistry();
      services.set('compose:recorder', handle);
      const warn = vi.fn();
      const logger = { ...createLogger(), warn };
      const baseCtx = createPipelineContext({ deck, services, logger });
      const slide: Slide = { ...makeSlide(), frontmatter: slideFrontmatter };
      const ctx = withSlide(baseCtx, slide);
      const plugin = asciinema({ via: 'compose:recorder' });
      const recipe: Recipe = {
        kind: 'asciinema',
        artifact: 'demo.cast',
        options: { inline: 'echo hi\n' },
      };
      return { ctx, plugin, recipe, warn };
    }

    it('does not warn when there are no markers', async () => {
      const { ctx, plugin, recipe, warn } = setup(0, {});
      await plugin.record?.(ctx, recipe);
      expect(warn).not.toHaveBeenCalled();
    });

    it('warns when markers exist but `clicks:` is missing', async () => {
      const { ctx, plugin, recipe, warn } = setup(3, {});
      await plugin.record?.(ctx, recipe);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]?.[0]).toMatch(
        /3 marker\(s\) recorded but `clicks:` is not set/,
      );
    });

    it('warns when `clicks:` does not match marker count', async () => {
      const { ctx, plugin, recipe, warn } = setup(3, { clicks: 2 });
      await plugin.record?.(ctx, recipe);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]?.[0]).toMatch(
        /3 marker\(s\) recorded but slide declares `clicks: 2`/,
      );
    });

    it('is silent when `clicks:` matches marker count', async () => {
      const { ctx, plugin, recipe, warn } = setup(3, { clicks: 3 });
      await plugin.record?.(ctx, recipe);
      expect(warn).not.toHaveBeenCalled();
    });
  });
});
