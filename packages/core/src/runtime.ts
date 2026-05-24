// Lifecycle dispatcher.
//
// Invariant: services are registered during `buildStart`, but `validate`
// runs *before* that (validate is dry-run-friendly and must not depend on
// driver state). Plugins must not call `ctx.services.require()` inside
// `validate`.

import { createPipelineContext, withSlide } from './context.js';
import { createLogger } from './logger.js';
import { parseDeck } from './parser.js';
import { createServiceRegistry } from './services.js';
import type {
  BuildSummary,
  DeckbakeConfig,
  DeckbakePlugin,
  Logger,
  PipelineContext,
  Recipe,
  RecipeResult,
} from './types.js';
import { validateCapabilities } from './validate-capabilities.js';

export interface Timing {
  readonly label: string;
  readonly kind?: string;
  readonly ms: number;
  readonly ok: boolean;
}

export interface RunBuildOptions {
  readonly execute: boolean;
  readonly keepUp?: boolean;
  readonly logger?: Logger;
}

export interface RunBuildResult {
  readonly summary: BuildSummary;
  readonly timings: readonly Timing[];
  readonly issues: readonly string[];
}

export async function runBuild(
  config: DeckbakeConfig,
  deckPath: string,
  opts: RunBuildOptions,
): Promise<RunBuildResult> {
  const logger = opts.logger ?? createLogger();
  const timings: Timing[] = [];
  const issues: string[] = [];
  const start = Date.now();

  let recorded = 0;
  let skipped = 0;
  let failed = 0;
  const perKind = new Map<string, KindStats>();

  const deck = await parseDeck(deckPath);
  const services = createServiceRegistry();
  const ctx = createPipelineContext({
    deck,
    services,
    logger,
    runOptions: {
      execute: opts.execute,
      keepUp: opts.keepUp ?? false,
      failFast: false,
    },
  });
  const plugins = [...config.plugins];
  const kindMap = buildKindMap(plugins);

  const capIssues = validateCapabilities(plugins);
  if (capIssues.length > 0) {
    for (const issue of capIssues) logger.error(issue);
    throw new Error(
      `capability validation failed: ${capIssues.length} issue(s)`,
    );
  }

  // Slides with recipes — pre-computed so each startTask gets a stable
  // [index/total] counter. Hidden slides + slides with no recipe block
  // are filtered out (the loop below skips them anyway, but counting
  // them in `total` would mislead the user).
  const recipeSlides = deck.slides.filter((s) => !s.hidden && s.recipe);
  const total = recipeSlides.length;
  const kinds = new Set(recipeSlides.map((s) => s.recipe?.kind ?? ''));
  kinds.delete('');

  try {
    await runHook(plugins, 'configResolved', ctx);
    await runHook(plugins, 'buildStart', ctx);

    if (total > 0) {
      const mode = opts.execute ? 'Baking' : 'Validating (dry-run)';
      logger.section(`${mode} — ${total} recipe(s), ${kinds.size} kind(s)`);
    }

    let index = 0;
    for (const slide of deck.slides) {
      if (slide.hidden || !slide.recipe) continue;
      const recipe = slide.recipe;
      index += 1;
      const label = `slide ${slide.index + 1} "${slide.title}"`;
      const plugin = kindMap.get(recipe.kind);

      if (!plugin) {
        const msg = `${label}: no plugin registered for kind '${recipe.kind}'`;
        issues.push(msg);
        logger.error(msg);
        skipped += 1;
        timings.push({ label, kind: recipe.kind, ms: 0, ok: false });
        bumpKind(perKind, recipe.kind, 0, false);
        continue;
      }

      const slideCtx = withSlide(ctx, slide);
      await runRecipeHook(plugins, 'recipeStart', slideCtx, recipe);

      const task = logger.startTask({
        label,
        index,
        total,
        kind: recipe.kind,
      });

      const slideIssues = plugin.validate?.(recipe, slideCtx) ?? [];
      const recipeStart = Date.now();
      let result: RecipeResult | Error | null = null;
      let ok = true;

      if (slideIssues.length > 0) {
        for (const issue of slideIssues) {
          issues.push(`${label}: ${issue}`);
        }
        skipped += 1;
        ok = false;
        result = new Error(`validation failed: ${slideIssues.join('; ')}`);
        task.fail(undefined, result);
      } else if (!opts.execute) {
        // Dry-run: validate-only path; the spinner blinks and immediately
        // resolves. Per-plugin `record()` artifact paths surface in
        // --execute mode.
        skipped += 1;
        task.succeed(`${label} (dry-run)`);
      } else if (plugin.record) {
        // Attach the task handle to the ctx so the recipe can surface
        // sub-progress via `ctx.task?.detail('› current step')`.
        const recipeCtx = withSlide(ctx, slide, task);
        try {
          result = await plugin.record(recipeCtx, recipe);
          recorded += 1;
          task.succeed();
        } catch (err) {
          result = err instanceof Error ? err : new Error(String(err));
          failed += 1;
          ok = false;
          task.fail(undefined, result);
        }
      } else {
        skipped += 1;
        task.succeed(`${label} (no record fn)`);
      }

      const ms = Date.now() - recipeStart;
      timings.push({ label, kind: recipe.kind, ms, ok });
      bumpKind(perKind, recipe.kind, ms, ok);

      if (result) {
        await runRecipeEndHook(plugins, slideCtx, recipe, result);
      }
    }
  } finally {
    const totalMs = Date.now() - start;
    const summary: BuildSummary = {
      recorded,
      skipped,
      failed,
      totalMs,
      perKind: Object.fromEntries(perKind),
    };
    printTimingSummary(logger, timings, perKind, totalMs);
    await runBuildEnd(plugins, ctx, summary);
  }

  const totalMs = Date.now() - start;
  return {
    summary: {
      recorded,
      skipped,
      failed,
      totalMs,
      perKind: Object.fromEntries(perKind),
    },
    timings,
    issues,
  };
}

function buildKindMap(
  plugins: readonly DeckbakePlugin[],
): Map<string, DeckbakePlugin> {
  const map = new Map<string, DeckbakePlugin>();
  for (const plugin of plugins) {
    if (plugin.kind) {
      const prior = map.get(plugin.kind);
      if (prior) {
        throw new Error(
          `two plugins claim kind '${plugin.kind}': '${prior.name}' and '${plugin.name}'`,
        );
      }
      map.set(plugin.kind, plugin);
    }
  }
  return map;
}

async function runHook(
  plugins: readonly DeckbakePlugin[],
  name: 'configResolved' | 'buildStart',
  ctx: PipelineContext,
): Promise<void> {
  for (const plugin of plugins) {
    const fn = plugin[name];
    if (fn) await fn.call(plugin, ctx);
  }
}

async function runRecipeHook(
  plugins: readonly DeckbakePlugin[],
  name: 'recipeStart',
  ctx: PipelineContext,
  recipe: Recipe,
): Promise<void> {
  for (const plugin of plugins) {
    const fn = plugin[name];
    if (fn) await fn.call(plugin, ctx, recipe);
  }
}

async function runRecipeEndHook(
  plugins: readonly DeckbakePlugin[],
  ctx: PipelineContext,
  recipe: Recipe,
  result: RecipeResult | Error,
): Promise<void> {
  for (const plugin of plugins) {
    if (plugin.recipeEnd) await plugin.recipeEnd(ctx, recipe, result);
  }
}

async function runBuildEnd(
  plugins: readonly DeckbakePlugin[],
  ctx: PipelineContext,
  summary: BuildSummary,
): Promise<void> {
  for (const plugin of plugins) {
    if (plugin.buildEnd) await plugin.buildEnd(ctx, summary);
  }
}

function bumpKind(
  perKind: Map<string, KindStats>,
  kind: string,
  ms: number,
  ok: boolean,
): void {
  const bucket = perKind.get(kind) ?? { count: 0, ms: 0, failed: 0 };
  bucket.count += 1;
  bucket.ms += ms;
  if (!ok) bucket.failed += 1;
  perKind.set(kind, bucket);
}

interface KindStats {
  count: number;
  ms: number;
  failed: number;
}

function printTimingSummary(
  logger: Logger,
  timings: readonly Timing[],
  perKind: ReadonlyMap<string, KindStats>,
  totalMs: number,
): void {
  if (timings.length === 0) {
    logger.step(`done in ${formatMs(totalMs)}`);
    return;
  }
  logger.section('Summary');
  let totalCount = 0;
  let totalFailed = 0;
  for (const [kind, bucket] of perKind) {
    totalCount += bucket.count;
    totalFailed += bucket.failed;
    const failedTag = bucket.failed > 0 ? `  (✗ ${bucket.failed} failed)` : '';
    logger.info(
      `  ${kind.padEnd(16)}${String(bucket.count).padStart(2)} recipe(s)  ${formatMs(bucket.ms).padStart(8)}${failedTag}`,
    );
  }
  const totalFailTag = totalFailed > 0 ? `  (✗ ${totalFailed} failed)` : '';
  logger.info(
    `  ${'total'.padEnd(16)}${String(totalCount).padStart(2)} recipe(s)  ${formatMs(totalMs).padStart(8)}${totalFailTag}`,
  );
}

function formatMs(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  const m = Math.floor(s / 60);
  const rs = (s - m * 60).toFixed(1);
  return `${m}m ${rs}s`;
}
