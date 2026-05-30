// Worked example that pressure-tests the plugin contract in ../types.ts.
//
// This file is NOT published (excluded via package.json `files`). Its only
// job is to compile, exercising every architectural seam end-to-end:
//
//   - a driver plugin (compose) registering services with exec handlers
//   - a recipe plugin (asciinema) consuming services via `via:`
//   - a recipe plugin (playwright-bdd) with mutually-exclusive options
//     and a generic `env:` block for consumer-specific frontmatter
//   - a recipe plugin (sqlcmd) writing JSON via the same exec seam
//   - a consumer's deckbake.config.ts using defineConfig
//
// If a change to ../types.ts forces this file to bend awkwardly, the
// contract is probably wrong — fix the contract, not the example.

import {
  type ArtifactDefaults,
  type DeckbakePlugin,
  defineConfig,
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
  readonly services: Readonly<
    Record<
      string,
      {
        readonly healthcheck?: string;
        readonly profile?: string;
      }
    >
  >;
}

export function compose(options: ComposeOptions): DeckbakePlugin {
  let project = '';
  return {
    name: 'driver-compose',
    capabilities: {
      provides: ['exec', 'interactive-shell', 'compose-overrides'],
    },
    async buildStart(ctx) {
      project =
        typeof options.project === 'function'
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

const ASCIINEMA_DEFAULTS: ArtifactDefaults = { subdir: 'casts', ext: 'cast' };

export function asciinema(options: AsciinemaOptions): DeckbakePlugin {
  const tapesDir = options.tapesDir ?? 'tapes';
  return {
    name: 'recipe-asciinema',
    kind: 'asciinema',
    capabilities: { requires: ['exec', 'interactive-shell'] },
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
      const artifact = ctx.resolveArtifact(recipe, ASCIINEMA_DEFAULTS);
      await ctx.mkdirArtifactParent(artifact);
      const tape = recipe.options['tape'] as string;
      await ctx.exec(
        ['asciinema', 'rec', '--command', `bash ${tapesDir}/${tape}`, artifact],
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
// Recipe plugin: playwright-bdd — exercises inline/file options + the
// generic `env:` block for consumer-specific frontmatter (tenant, auth,
// etc.). The plugin owns the `DECKBAKE_*` prefix and merges it with the
// recipe's `env:`.
// ---------------------------------------------------------------------------

interface PlaywrightBddOptions {
  readonly via: string;
  readonly featuresDir?: string;
  readonly steps: string;
}

const PLAYWRIGHT_DEFAULTS: ArtifactDefaults = {
  subdir: 'videos',
  ext: 'webm',
};

export function playwrightBdd(options: PlaywrightBddOptions): DeckbakePlugin {
  return {
    name: 'recipe-playwright-bdd',
    kind: 'playwright-bdd',
    capabilities: { requires: ['compose-overrides'] },
    validate(recipe) {
      const issues: string[] = [];
      const feature = recipe.options['feature'];
      const gherkin = recipe.options['gherkin'];
      const hasFeature = typeof feature === 'string';
      const hasGherkin = typeof gherkin === 'string';
      if (hasFeature === hasGherkin) {
        issues.push(
          'recipe.playwright-bdd: exactly one of {feature, gherkin} required',
        );
      }
      const recipeEnv = recipe.options['env'];
      if (recipeEnv !== undefined) {
        if (
          typeof recipeEnv !== 'object' ||
          recipeEnv === null ||
          Array.isArray(recipeEnv)
        ) {
          issues.push('recipe.playwright-bdd.env: expected a string map');
        } else {
          for (const [k, v] of Object.entries(recipeEnv)) {
            if (typeof v !== 'string') {
              issues.push(`recipe.playwright-bdd.env.${k}: expected string`);
            }
            if (k.startsWith('DECKBAKE_')) {
              issues.push(
                `recipe.playwright-bdd.env.${k}: reserved prefix DECKBAKE_*`,
              );
            }
          }
        }
      }
      return issues;
    },
    async record(ctx, recipe) {
      const start = Date.now();
      const artifact = ctx.resolveArtifact(recipe, PLAYWRIGHT_DEFAULTS);
      await ctx.mkdirArtifactParent(artifact);
      const env: Record<string, string> = {
        DECKBAKE_TAG: (recipe.options['tag'] as string | undefined) ?? 'run',
      };
      const recipeEnv = recipe.options['env'] as
        | Record<string, string>
        | undefined;
      if (recipeEnv) Object.assign(env, recipeEnv);
      await ctx.exec(['node', 'playwright-runner.js'], {
        via: options.via,
        env,
      });
      void options.steps;
      return { artifact, bytes: 0, durationMs: Date.now() - start };
    },
  };
}

// ---------------------------------------------------------------------------
// Recipe plugin: sqlcmd — JSON snapshot via a SQL service
// ---------------------------------------------------------------------------

interface SqlcmdOptions {
  readonly via: string;
}

const SQLCMD_DEFAULTS: ArtifactDefaults = { subdir: 'sql', ext: 'json' };

export function sqlcmd(options: SqlcmdOptions): DeckbakePlugin {
  return {
    name: 'recipe-sqlcmd',
    kind: 'sqlcmd',
    capabilities: { requires: ['exec'] },
    validate(recipe) {
      const inline = recipe.options['inline'];
      const file = recipe.options['file'];
      const hasInline = typeof inline === 'string';
      const hasFile = typeof file === 'string';
      if (hasInline === hasFile) {
        return ['recipe.sqlcmd: exactly one of {inline, file} required'];
      }
      return [];
    },
    async record(ctx, recipe) {
      const start = Date.now();
      const artifact = ctx.resolveArtifact(recipe, SQLCMD_DEFAULTS);
      await ctx.mkdirArtifactParent(artifact);
      await ctx.exec(['sqlcmd', '-Q', String(recipe.options['inline'] ?? '')], {
        via: options.via,
      });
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
    sqlcmd({ via: 'compose:mssql' }),
  ],
});
