// Worked example that pressure-tests the plugin contract in ../types.ts.
//
// This file is NOT published (excluded via package.json `files`). Its only
// job is to compile, exercising every architectural seam end-to-end:
//
//   - a driver plugin (compose) registering services with exec handlers
//   - a recipe plugin (asciinema) consuming services via `via:`
//   - a recipe plugin (playwright-bdd) with mutually-exclusive options
//     and a cross-cutting `tenant` field
//   - a consumer's deckbake.config.ts using defineConfig
//
// If a change to ../types.ts forces this file to bend awkwardly, the
// contract is probably wrong — fix the contract, not the example.

import {
  defineConfig,
  type DeckbakePlugin,
  type ExecFn,
  type PipelineContext,
  type Recipe,
} from '../index.js';

// ---------------------------------------------------------------------------
// Driver plugin: docker compose lifecycle + service registration
// ---------------------------------------------------------------------------

interface ComposeOptions {
  readonly file: string;
  readonly project?: string | ((ctx: { deckName: string }) => string);
  readonly services: Readonly<Record<string, {
    readonly healthcheck?: string;
    readonly profile?: string;
  }>>;
}

export function compose(options: ComposeOptions): DeckbakePlugin {
  let project = '';
  return {
    name: 'driver-compose',
    async buildStart(ctx) {
      project = typeof options.project === 'function'
        ? options.project({ deckName: ctx.deck.name })
        : (options.project ?? `deckbake-${ctx.deck.name}`);

      ctx.logger.step(`compose up [${project}]`);
      // real impl: docker compose -p $project -f $file up -d --wait

      for (const name of Object.keys(options.services)) {
        const handleExec: ExecFn = async (cmd, opts) => {
          // real impl: docker compose -p $project -f $file exec $name $cmd
          void cmd;
          void opts;
          return { stdout: '', stderr: '', exitCode: 0 };
        };
        ctx.services.set(`compose:${name}`, {
          driver: 'compose',
          name,
          exec: handleExec,
        });
      }
    },
    async buildEnd(ctx) {
      ctx.logger.step(`compose down [${project}]`);
      // real impl: docker compose -p $project -f $file down -v
    },
  };
}

// ---------------------------------------------------------------------------
// Recipe plugin: terminal recording via asciinema
// ---------------------------------------------------------------------------

interface AsciinemaOptions {
  readonly via: string;
  readonly tapesDir?: string;
}

export function asciinema(options: AsciinemaOptions): DeckbakePlugin {
  const tapesDir = options.tapesDir ?? 'tapes';
  return {
    name: 'recipe-asciinema',
    kind: 'asciinema',
    validate(recipe) {
      const issues: string[] = [];
      const tape = recipe.options['tape'];
      if (typeof tape !== 'string') {
        issues.push('recipe.asciinema.tape: required string');
      }
      return issues;
    },
    async record(ctx: PipelineContext, recipe: Recipe) {
      const start = Date.now();
      const artifact = ctx.resolveArtifact(recipe);
      const tape = recipe.options['tape'] as string;
      await ctx.exec(
        [
          'asciinema',
          'rec',
          '--command',
          `bash ${tapesDir}/${tape}`,
          artifact,
        ],
        { via: options.via },
      );
      return {
        artifact,
        bytes: 0,
        durationMs: Date.now() - start,
      };
    },
  };
}

// ---------------------------------------------------------------------------
// Recipe plugin: playwright-bdd — exercises tenant + inline/file options
// ---------------------------------------------------------------------------

interface PlaywrightBddOptions {
  readonly via: string;
  readonly featuresDir?: string;
  readonly steps: string;
}

export function playwrightBdd(
  options: PlaywrightBddOptions,
): DeckbakePlugin {
  return {
    name: 'recipe-playwright-bdd',
    kind: 'playwright-bdd',
    validate(recipe) {
      const issues: string[] = [];
      const feature = recipe.options['feature'];
      const inline = recipe.options['inline'];
      const hasFeature = typeof feature === 'string';
      const hasInline = typeof inline === 'string';
      if (hasFeature === hasInline) {
        issues.push(
          'recipe.playwright-bdd: exactly one of {feature, inline} required',
        );
      }
      return issues;
    },
    async record(ctx, recipe) {
      const start = Date.now();
      const artifact = ctx.resolveArtifact(recipe);
      const tenant = recipe.options['tenant'];
      const env = typeof tenant === 'string'
        ? { DECKBAKE_TENANT: tenant }
        : undefined;
      await ctx.exec(
        ['node', 'playwright-runner.js'],
        env ? { via: options.via, env } : { via: options.via },
      );
      void options.steps;
      return { artifact, bytes: 0, durationMs: Date.now() - start };
    },
  };
}

// ---------------------------------------------------------------------------
// What a consumer writes in deckbake.config.ts
// ---------------------------------------------------------------------------

export const exampleConfig = defineConfig({
  deck: 'slides/slides.md',
  plugins: [
    compose({
      file: 'docker/compose.yaml',
      project: ({ deckName }) => `mydemo-${deckName}`,
      services: {
        mssql: { healthcheck: 'sqlcmd -Q "SELECT 1"' },
        web: { healthcheck: '/healthz' },
        recorder: {},
        playwright: { profile: 'browser' },
      },
    }),
    asciinema({
      via: 'compose:recorder',
      tapesDir: 'tapes',
    }),
    playwrightBdd({
      via: 'compose:playwright',
      featuresDir: 'browser/features',
      steps: './packages/bdd-steps/dist/index.js',
    }),
  ],
});
