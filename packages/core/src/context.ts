import { mkdir } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';
import { resolveArtifact } from './resolve-artifact.js';
import type {
  ArtifactDefaults,
  Deck,
  ExecFn,
  Logger,
  PipelineContext,
  Recipe,
  RunOptions,
  ServiceRegistry,
  Slide,
  TaskHandle,
} from './types.js';

const DEFAULT_RUN_OPTIONS: RunOptions = {
  execute: false,
  keepUp: false,
  failFast: false,
};

export interface CreateContextOptions {
  readonly deck: Deck;
  readonly services: ServiceRegistry;
  readonly logger: Logger;
  readonly state?: Map<string, unknown>;
  readonly runOptions?: RunOptions;
}

export function createPipelineContext(
  opts: CreateContextOptions,
): PipelineContext {
  return buildContext(opts, null);
}

export function withSlide(
  ctx: PipelineContext,
  slide: Slide,
  task?: TaskHandle,
): PipelineContext {
  return buildContext(
    {
      deck: ctx.deck,
      services: ctx.services,
      logger: ctx.logger,
      state: ctx.state,
      runOptions: ctx.runOptions,
    },
    slide,
    task ?? ctx.task,
  );
}

function buildContext(
  opts: CreateContextOptions,
  slide: Slide | null,
  task?: TaskHandle,
): PipelineContext {
  const state = opts.state ?? new Map<string, unknown>();
  const runOptions = opts.runOptions ?? DEFAULT_RUN_OPTIONS;

  const exec: ExecFn = async (cmd, execOpts) => {
    if (!execOpts?.via) {
      throw new Error(
        `ctx.exec: 'via' is required (use { via: '<driver>:<service>' }); cmd was: ${cmd.join(' ')}`,
      );
    }
    const handle = opts.services.require(execOpts.via);
    if (!handle.exec) {
      throw new Error(
        `service '${execOpts.via}' has no exec handler (driver: ${handle.driver})`,
      );
    }
    return handle.exec(cmd, execOpts);
  };

  return {
    deck: opts.deck,
    state,
    services: opts.services,
    logger: opts.logger,
    exec,
    runOptions,
    ...(task !== undefined ? { task } : {}),
    ...(slide !== null ? { slide } : {}),
    resolveArtifact(recipe: Recipe, defaults: ArtifactDefaults) {
      const title = slide?.title;
      if (!title) {
        throw new Error(
          'resolveArtifact: no slide title in scope; only call inside record()/validate()',
        );
      }
      return resolveArtifact(recipe, opts.deck, title, defaults);
    },
    async mkdirArtifactParent(artifactPath: string) {
      // Match the pre-Phase-3 ensureArtifactDir behaviour: resolve against
      // process.cwd(), not deck.dir. The artifact path is rendered as
      // `<deck.publicDir>/<subdir>/<file>` where deck.publicDir defaults
      // to 'slides/public' — that's relative to the CLI's working dir,
      // not to deck.dir. Changing the anchor here would silently move
      // artifact output for every existing deck.
      const absolute = isAbsolute(artifactPath)
        ? artifactPath
        : resolve(process.cwd(), artifactPath);
      await mkdir(dirname(absolute), { recursive: true });
    },
  };
}
