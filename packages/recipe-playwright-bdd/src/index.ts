// recipe-playwright-bdd — browser recording via Playwright + BDD, with
// the <BrowserCast> Slidev component.
//
// Phase 10 design (see PHASES.md + BUILD-MODEL.md):
//   - The recipe owns the runtime. It ships a Dockerfile + entrypoint
//     under `image/`, staged into `<deck.dir>/.deckbake/playwright-runner/`
//     at the recipe's configResolved hook.
//   - The recipe writes `.deckbake/playwright-bdd.compose.yaml` (an
//     override) at the same hook. Driver-compose's `compose-overrides`
//     capability globs `.deckbake/*.compose.yaml` and `-f`s every match
//     at `docker compose up --build` time.
//   - Consumer's `recipes/steps/package.json` is the source of truth for
//     runtime deps (playwright-bdd, @cucumber/cucumber, @playwright/test,
//     plus any project-specific extras like mouse-helper). The Dockerfile
//     copies it in and `npm install`s on Linux inside the container —
//     consumer's host node_modules NEVER cross the bind-mount boundary.
//   - Container paths are image-fixed (`/work/features`, `/work/steps`,
//     `/out`); host paths are deckbake-fixed (`recipes/`, `recipes/steps/`,
//     `.deckbake/playwright-out/`). No PathPair, no recipe path options.
//
// Recipe shape:
//   recipe:
//     playwright-bdd:
//       feature: cost-centers.feature  # OR `gherkin: |` (inline synth)
//       tag: cost-centers              # optional; default basename(feature)
//       artifact: cost-centers.webm    # optional
//       env:                           # optional; passed verbatim to runner
//         MPLEO_BASE_URL: http://web
//
// Plugin-internal entrypoint contract:
//   docker compose exec <service> /entrypoint.sh <tag>
// (No env transport for the tag — positional arg only.)

import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, stat } from 'node:fs/promises';
import { isAbsolute, join, resolve as resolvePath } from 'node:path';
import type { ArtifactDefaults, DeckbakePlugin } from '@deckbake/core';
import { resolvePaths, stageRunner } from './stage.js';
import { type SynthFeatureHandle, writeSynthFeature } from './synth-feature.js';

export interface PlaywrightBddOptions {
  // Service handle to dispatch into. Defaults to 'compose:playwright' — the
  // recipe writes a `playwright` service into the auto-discovered override.
  // Override to retarget the service name; the override is regenerated to
  // match.
  readonly via?: string;
  // Output directory on host (relative to deck.dir). Defaults to
  // '.deckbake/playwright-out'. Honoured both for finding the runner's
  // webm and for the bind-mount in the generated compose override.
  readonly outDir?: string;
  // Env vars passed to `docker compose exec -e ...` for every BDD recipe
  // run by this plugin. Per-recipe `env:` in slides.md merges on top and
  // wins per key. Typical use: forward a host-side secret once in
  // deckbake.config.ts (`env: { MPLEO_SA_PASSWORD: process.env['MPLEO_SA_PASSWORD'] ?? '' }`)
  // instead of repeating the same block on every BDD slide.
  readonly env?: Readonly<Record<string, string>>;
}

const ARTIFACT_DEFAULTS: ArtifactDefaults = {
  subdir: 'deckbake',
  ext: 'webm',
};

const DEFAULT_VIA = 'compose:playwright';

export function playwrightBdd(opts: PlaywrightBddOptions = {}): DeckbakePlugin {
  const via = opts.via ?? DEFAULT_VIA;
  const serviceName = via.includes(':') ? via.split(':')[1]! : via;

  return {
    name: 'recipe-playwright-bdd',
    kind: 'playwright-bdd',
    capabilities: { requires: ['compose-overrides'] },
    validate(recipe, ctx) {
      const issues: string[] = [];

      const feature = recipe.options['feature'];
      const gherkin = recipe.options['gherkin'];
      const hasFeature = typeof feature === 'string' && feature.length > 0;
      const hasGherkin = typeof gherkin === 'string' && gherkin.length > 0;
      if (hasFeature === hasGherkin) {
        issues.push(
          'recipe.playwright-bdd: exactly one of {feature, gherkin} required',
        );
      }

      if (hasFeature) {
        const { featuresDirHost } = resolvePaths(ctx.deck.dir);
        const filePath = join(featuresDirHost, feature as string);
        if (!existsSync(filePath)) {
          issues.push(
            `recipe.playwright-bdd.feature: file not found (${filePath})`,
          );
        }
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
          for (const [k, v] of Object.entries(
            recipeEnv as Record<string, unknown>,
          )) {
            if (typeof v !== 'string') {
              issues.push(`recipe.playwright-bdd.env.${k}: expected a string`);
            }
          }
        }
      }

      const tag = recipe.options['tag'];
      if (tag !== undefined && typeof tag !== 'string') {
        issues.push('recipe.playwright-bdd.tag: expected a string');
      }

      return issues;
    },
    async configResolved(ctx) {
      // Dry-run short-circuit: nothing to stage if we're not going to
      // actually build/run. Keeps `deckbake build` Docker-free for fast
      // author iteration, mirroring driver-compose's own dry-run behaviour.
      if (!ctx.runOptions.execute) return;

      const customOut = opts.outDir;
      const outMountHost = customOut
        ? customOut.startsWith('./') || isAbsolute(customOut)
          ? customOut
          : `./${customOut}`
        : './.deckbake/playwright-out';

      await stageRunner({
        deckDir: ctx.deck.dir,
        serviceName,
        outMount: { host: outMountHost, container: '/out' },
      });
    },
    async record(ctx, recipe) {
      const start = Date.now();
      const paths = resolvePaths(ctx.deck.dir);
      const outDirHost = opts.outDir
        ? isAbsolute(opts.outDir)
          ? opts.outDir
          : join(ctx.deck.dir, opts.outDir)
        : paths.outDirHost;

      const tag = deriveTag(recipe);
      const artifactPath = ctx.resolveArtifact(recipe, ARTIFACT_DEFAULTS);
      await ctx.mkdirArtifactParent(artifactPath);

      // Ensure host-side outDir exists before exec; without it docker
      // creates the bind-mount target root-owned on Linux hosts.
      await mkdir(outDirHost, { recursive: true });

      let synth: SynthFeatureHandle | undefined;
      const gherkin = recipe.options['gherkin'];
      if (typeof gherkin === 'string' && gherkin.length > 0) {
        await mkdir(paths.synthDirHost, { recursive: true });
        synth = await writeSynthFeature({
          featuresDirHost: paths.featuresDirHost,
          tag,
          gherkin,
        });
      }

      const recipeEnv = recipe.options['env'] as
        | Record<string, string>
        | undefined;
      // Per-recipe `env:` wins per key over plugin-level — more specific
      // scope overrides less specific.
      const mergedEnv = { ...opts.env, ...recipeEnv };
      const hasEnv = Object.keys(mergedEnv).length > 0;

      const task = ctx.task;
      try {
        await ctx.exec(['/entrypoint.sh', tag], {
          via,
          ...(hasEnv ? { env: mergedEnv } : {}),
          // Stream interesting lines from `npx playwright test` to the
          // parent task's sub-row so the user sees per-scenario progress
          // instead of a silent spinner for 30s+ runs.
          ...(task
            ? {
                onStdout(line: string) {
                  // Filter to lines the user actually wants to watch
                  // tick by — running banner, per-scenario pass/fail
                  // markers, gherkin step prefixes. Drop the noisy rest
                  // (DEBUG, attachment paths, traceback frames).
                  if (
                    /^Running \d+/.test(line) ||
                    /^\s*[›·✓✘]/.test(line) ||
                    /^\s*[GWTA] /.test(line)
                  ) {
                    task.detail(`› ${line.trim()}`);
                  }
                },
              }
            : {}),
        });
      } finally {
        if (synth) await synth.cleanup();
      }

      const srcWebm = join(outDirHost, `${tag}.webm`);
      if (!existsSync(srcWebm)) {
        throw new Error(
          `recipe.playwright-bdd: runner produced no ${tag}.webm in ${outDirHost}`,
        );
      }

      const absArtifact = resolvePath(process.cwd(), artifactPath);
      await copyFile(srcWebm, absArtifact);
      const sizeBytes = (await stat(absArtifact)).size;

      // Sidecars next to the artifact (same stem, different ext).
      const artifactStem = stripExt(absArtifact, '.webm');
      const sidecars = [
        { ext: '.chapters.vtt', src: join(outDirHost, `${tag}.chapters.vtt`) },
        {
          ext: '.timeline.json',
          src: join(outDirHost, `${tag}.timeline.json`),
        },
      ];
      for (const s of sidecars) {
        if (existsSync(s.src)) {
          await copyFile(s.src, `${artifactStem}${s.ext}`);
        }
      }

      // Each chapter cue is a click step for <BrowserCast chapters="...">.
      // Warn loud at build time when slide `clicks:` drifts from the cue
      // count, so the deck author hears about it before presentation.
      const vttPath = `${artifactStem}.chapters.vtt`;
      let chapterCount = 0;
      if (existsSync(vttPath)) {
        chapterCount = countVttCues(await readFile(vttPath, 'utf8'));
        if (chapterCount > 0) {
          const declared = ctx.slide?.frontmatter['clicks'];
          if (typeof declared !== 'number') {
            ctx.logger.warn(
              `recipe.playwright-bdd: ${chapterCount} chapter cue(s) in ${tag}.chapters.vtt but \`clicks:\` is not set on the slide — add \`clicks: ${chapterCount}\` to enable click-driven chapter advance`,
            );
          } else if (declared !== chapterCount) {
            ctx.logger.warn(
              `recipe.playwright-bdd: ${chapterCount} chapter cue(s) in ${tag}.chapters.vtt but slide declares \`clicks: ${declared}\` — values should match`,
            );
          }
        }
      }

      return {
        artifact: artifactPath,
        bytes: sizeBytes,
        durationMs: Date.now() - start,
        extra: { chapterCount },
      };
    },
  };
}

export default playwrightBdd;

function deriveTag(recipe: {
  options: Readonly<Record<string, unknown>>;
}): string {
  const raw = recipe.options['tag'];
  if (typeof raw === 'string' && raw.length > 0) return raw;
  const feature = recipe.options['feature'];
  if (typeof feature === 'string' && feature.length > 0) {
    const base = feature.replace(/\\/g, '/').split('/').pop() ?? feature;
    return base.replace(/\.feature$/i, '');
  }
  return 'synth';
}

function stripExt(p: string, ext: string): string {
  return p.toLowerCase().endsWith(ext.toLowerCase())
    ? p.slice(0, -ext.length)
    : p;
}

// Count WebVTT cues by spotting blocks that contain a timecode line
// (HH:MM:SS.mmm --> HH:MM:SS.mmm). Avoids a full parser dep — cues are
// `\n\n`-separated and every cue has exactly one timecode line.
const VTT_TIMECODE_RE =
  /^\d{2}:\d{2}:\d{2}\.\d{3}\s+-->\s+\d{2}:\d{2}:\d{2}\.\d{3}/m;
export function countVttCues(vtt: string): number {
  return vtt.split(/\r?\n\s*\r?\n/).filter((b) => VTT_TIMECODE_RE.test(b))
    .length;
}
