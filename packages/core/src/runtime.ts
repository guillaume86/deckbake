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
  // 'ok'      — recipe ran (or was dry-run / had no record fn) and
  //             didn't fail.
  // 'failed'  — record() threw, validate() returned issues, or no
  //             plugin registered for the kind.
  // 'skipped' — `--fail-fast` aborted the run before this recipe
  //             would have been attempted.
  readonly status: 'ok' | 'failed' | 'skipped';
}

export interface RunBuildOptions {
  readonly execute: boolean;
  readonly keepUp?: boolean;
  // Stop the recipe loop on the first failure (validation issues,
  // missing plugin, or thrown record()). Subsequent recipe slides land
  // in the timing summary as 'skipped'. buildEnd + printTimingSummary
  // still run from the outer finally so docker compose down etc.
  // happen normally.
  readonly failFast?: boolean;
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
      failFast: opts.failFast ?? false,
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

  // Hoisted so the finally can surface the explicit abort notice
  // alongside printTimingSummary.
  const failFast = opts.failFast ?? false;
  let aborted = false;
  let abortLabel: string | null = null;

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

      // Earlier slide failed and --fail-fast is on: don't run, just
      // record the slide as 'skipped' so the summary tells the full
      // story (and tests can assert it).
      if (aborted) {
        skipped += 1;
        timings.push({ label, kind: recipe.kind, ms: 0, status: 'skipped' });
        bumpKind(perKind, recipe.kind, 0, 'skipped');
        continue;
      }

      const plugin = kindMap.get(recipe.kind);

      if (!plugin) {
        const msg = `${label}: no plugin registered for kind '${recipe.kind}'`;
        issues.push(msg);
        logger.error(msg);
        failed += 1;
        timings.push({ label, kind: recipe.kind, ms: 0, status: 'failed' });
        bumpKind(perKind, recipe.kind, 0, 'failed');
        if (failFast) {
          aborted = true;
          abortLabel = label;
        }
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
      let status: 'ok' | 'failed' = 'ok';

      if (slideIssues.length > 0) {
        for (const issue of slideIssues) {
          issues.push(`${label}: ${issue}`);
        }
        failed += 1;
        status = 'failed';
        result = new Error(`validation failed: ${slideIssues.join('; ')}`);
        task.fail(undefined, result);
      } else if (!opts.execute) {
        // Dry-run: validate-only path; the spinner blinks and immediately
        // resolves. Per-plugin `record()` artifact paths surface in the
        // default (non-dry-run) mode.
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
          status = 'failed';
          task.fail(undefined, result);
        }
      } else {
        skipped += 1;
        task.succeed(`${label} (no record fn)`);
      }

      const ms = Date.now() - recipeStart;
      timings.push({ label, kind: recipe.kind, ms, status });
      bumpKind(perKind, recipe.kind, ms, status);

      if (result) {
        await runRecipeEndHook(plugins, slideCtx, recipe, result);
      }

      if (failFast && status === 'failed') {
        aborted = true;
        abortLabel = label;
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
    if (aborted) {
      logger.warn(
        `aborted after ${abortLabel ?? 'first failure'}: --fail-fast`,
      );
    }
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
  status: 'ok' | 'failed' | 'skipped',
): void {
  const bucket = perKind.get(kind) ?? {
    count: 0,
    ms: 0,
    failed: 0,
    skipped: 0,
  };
  bucket.count += 1;
  bucket.ms += ms;
  if (status === 'failed') bucket.failed += 1;
  if (status === 'skipped') bucket.skipped += 1;
  perKind.set(kind, bucket);
}

interface KindStats {
  count: number;
  ms: number;
  failed: number;
  skipped: number;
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
  // The leading count = "recipes that ran" (succeeded + failed).
  // Skipped recipes never attempted, so their time is 0 and the count
  // line would otherwise read inconsistently: "2 recipe(s) ... 4m 25s
  // (↷ 1 skipped)" looks like 2 ran in 4m 25s when really 1 did.
  let totalRan = 0;
  let totalFailed = 0;
  let totalSkipped = 0;
  for (const [kind, bucket] of perKind) {
    const ran = bucket.count - bucket.skipped;
    totalRan += ran;
    totalFailed += bucket.failed;
    totalSkipped += bucket.skipped;
    logger.info(
      `  ${kind.padEnd(16)}${String(ran).padStart(2)} recipe(s)  ${formatMs(bucket.ms).padStart(8)}${tagFor(bucket.failed, bucket.skipped)}`,
    );
  }
  logger.info(
    `  ${'total'.padEnd(16)}${String(totalRan).padStart(2)} recipe(s)  ${formatMs(totalMs).padStart(8)}${tagFor(totalFailed, totalSkipped)}`,
  );
}

function tagFor(failed: number, skipped: number): string {
  const parts: string[] = [];
  if (failed > 0) parts.push(`✗ ${failed} failed`);
  if (skipped > 0) parts.push(`↷ ${skipped} skipped`);
  return parts.length > 0 ? `  (${parts.join(', ')})` : '';
}

function formatMs(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  const m = Math.floor(s / 60);
  const rs = (s - m * 60).toFixed(1);
  return `${m}m ${rs}s`;
}
