import { type KindDefault, resolveArtifact } from './resolve-artifact.js';
import type {
  Deck,
  ExecFn,
  Logger,
  PipelineContext,
  Recipe,
  RunOptions,
  ServiceRegistry,
  Slide,
} from './types.js';

const DEFAULT_RUN_OPTIONS: RunOptions = { execute: false, keepUp: false };

export interface CreateContextOptions {
  readonly deck: Deck;
  readonly services: ServiceRegistry;
  readonly logger: Logger;
  readonly kindDefaults: Readonly<Record<string, KindDefault>>;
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
  kindDefaults: Readonly<Record<string, KindDefault>>,
): PipelineContext {
  return buildContext(
    {
      deck: ctx.deck,
      services: ctx.services,
      logger: ctx.logger,
      kindDefaults,
      state: ctx.state,
      runOptions: ctx.runOptions,
    },
    slide,
  );
}

function buildContext(
  opts: CreateContextOptions,
  slide: Slide | null,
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
    resolveArtifact(recipe: Recipe, suggested?: string) {
      const title = suggested ?? slide?.title;
      if (!title) {
        throw new Error(
          'resolveArtifact: no slide title in scope; pass `suggested` explicitly when calling outside a recipe',
        );
      }
      return resolveArtifact(recipe, opts.deck, title, opts.kindDefaults);
    },
  };
}
