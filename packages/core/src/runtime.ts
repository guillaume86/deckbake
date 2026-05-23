// Lifecycle dispatcher.
//
// Invariant: services are registered during `buildStart`, but `validate`
// runs *before* that (validate is dry-run-friendly and must not depend on
// driver state). Plugins must not call `ctx.services.require()` inside
// `validate`.

import { mkdir } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';
import { createPipelineContext, withSlide } from './context.js';
import { createLogger } from './logger.js';
import { parseDeck } from './parser.js';
import { DEFAULT_KIND_DEFAULTS, type KindDefault } from './resolve-artifact.js';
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
  readonly kindDefaults?: Readonly<Record<string, KindDefault>>;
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
  const kindDefaults = opts.kindDefaults ?? DEFAULT_KIND_DEFAULTS;
  const timings: Timing[] = [];
  const issues: string[] = [];
  const start = Date.now();

  let recorded = 0;
  let skipped = 0;
  let failed = 0;
  const perKind = new Map<string, { count: number; ms: number }>();

  const deck = await parseDeck(deckPath);
  const services = createServiceRegistry();
  const ctx = createPipelineContext({
    deck,
    services,
    logger,
    kindDefaults,
    runOptions: { execute: opts.execute, keepUp: opts.keepUp ?? false },
  });
  const plugins = [...config.plugins];
  const kindMap = buildKindMap(plugins);

  try {
    await runHook(plugins, 'configResolved', ctx);
    await runHook(plugins, 'buildStart', ctx);

    for (const slide of deck.slides) {
      if (slide.hidden || !slide.recipe) continue;
      const recipe = slide.recipe;
      const label = `slide ${slide.index + 1} "${slide.title}"`;
      const plugin = kindMap.get(recipe.kind);

      if (!plugin) {
        const msg = `${label}: no plugin registered for kind '${recipe.kind}'`;
        issues.push(msg);
        logger.error(msg);
        skipped += 1;
        timings.push({ label, kind: recipe.kind, ms: 0, ok: false });
        continue;
      }

      const slideCtx = withSlide(ctx, slide, kindDefaults);
      await runRecipeHook(plugins, 'recipeStart', slideCtx, recipe);

      const slideIssues = plugin.validate?.(recipe, slideCtx) ?? [];
      const recipeStart = Date.now();
      let result: RecipeResult | Error | null = null;
      let ok = true;

      if (slideIssues.length > 0) {
        for (const issue of slideIssues) {
          const msg = `${label}: ${issue}`;
          issues.push(msg);
          logger.error(msg);
        }
        skipped += 1;
        result = new Error(`validation failed: ${slideIssues.join('; ')}`);
        ok = false;
      } else if (!opts.execute) {
        const artifact = slideCtx.resolveArtifact(recipe);
        logger.step(`${label} [${recipe.kind}] → ${artifact}`);
        skipped += 1;
      } else if (plugin.record) {
        try {
          // Ensure the artifact's parent dir exists on the host before
          // record() runs. Some recorders (e.g. asciinema-automation)
          // silently exit 0 without writing if the dir is missing — and
          // for the compose driver, "on the host" matters because bind
          // mounts propagate the dir into the container.
          await ensureArtifactDir(slideCtx.resolveArtifact(recipe));
          result = await plugin.record(slideCtx, recipe);
          recorded += 1;
        } catch (err) {
          result = err instanceof Error ? err : new Error(String(err));
          failed += 1;
          ok = false;
          logger.error(`${label}: ${result.message}`);
        }
      } else {
        skipped += 1;
      }

      const ms = Date.now() - recipeStart;
      timings.push({ label, kind: recipe.kind, ms, ok });

      const bucket = perKind.get(recipe.kind) ?? { count: 0, ms: 0 };
      bucket.count += 1;
      bucket.ms += ms;
      perKind.set(recipe.kind, bucket);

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

async function ensureArtifactDir(artifact: string): Promise<void> {
  const absolute = isAbsolute(artifact)
    ? artifact
    : resolve(process.cwd(), artifact);
  await mkdir(dirname(absolute), { recursive: true });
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

function printTimingSummary(
  logger: Logger,
  timings: readonly Timing[],
  perKind: ReadonlyMap<string, { count: number; ms: number }>,
  totalMs: number,
): void {
  if (timings.length === 0) {
    logger.step(`done in ${formatMs(totalMs)}`);
    return;
  }
  logger.step('timing summary:');
  for (const t of timings) {
    const mark = t.ok ? 'OK' : 'X';
    logger.step(`  ${mark} ${t.label} [${t.kind ?? '-'}] ${formatMs(t.ms)}`);
  }
  for (const [kind, bucket] of perKind) {
    logger.step(
      `  · ${kind}: ${bucket.count} recipe(s), ${formatMs(bucket.ms)}`,
    );
  }
  logger.step(`total: ${formatMs(totalMs)}`);
}

function formatMs(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  const m = Math.floor(s / 60);
  const rs = (s - m * 60).toFixed(1);
  return `${m}m ${rs}s`;
}
