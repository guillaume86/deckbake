// recipe-playwright-bdd — browser recording via Playwright + BDD, with
// the <BrowserCast> player.
//
// Recipe shape:
//   recipe:
//     playwright-bdd:
//       feature: cost-centers.feature     # OR `gherkin: |` (inline synth)
//       tag: cost-centers                 # optional; defaults to basename(feature)
//       artifact: cost-centers.webm       # optional; defaults to <tag>.webm
//       env:                              # optional; passed verbatim to runner
//         TENANT: foo
//         STORAGE_STATE: /shared/auth.json
//
// The plugin does NOT ship a runner image. It dispatches an exec via
// `via:` against whatever playwright service the consumer wires in. The
// runner must:
//   - honour these plugin-owned env vars:
//       DECKBAKE_TAG          the @<tag> to grep features by
//       DECKBAKE_OUT_DIR      container path to write <tag>.webm under
//       DECKBAKE_FEATURES_DIR container path the runner globs for *.feature
//       DECKBAKE_STEPS_DIR    container path for step impls
//   - honour any vars from the recipe's `env:` block, passed verbatim
//   - write <DECKBAKE_TAG>.webm to <DECKBAKE_OUT_DIR>; sidecars optional
//     (<tag>.chapters.vtt, <tag>.timeline.json)
//   - exit non-zero on test failure (ExecError bubbles)
//
// Reserved env prefix: `DECKBAKE_*`. Recipes cannot set keys with this
// prefix; validate-time rejects collisions.

import { existsSync } from 'node:fs';
import { copyFile, stat } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import type { ArtifactDefaults, DeckbakePlugin } from '@deckbake/core';
import { type SynthFeatureHandle, writeSynthFeature } from './synth-feature.js';

// A path that may differ host-vs-container (driver-compose dispatches
// `exec` inside a container, but the plugin reads outputs on the host).
// Plain strings are used identically on both sides (driver-local).
export type PathPair =
  | string
  | { readonly host: string; readonly container: string };

export interface PlaywrightBddOptions {
  readonly via: string;
  readonly featuresDir?: PathPair;
  readonly stepsDir?: PathPair;
  readonly outDir?: PathPair;
  // Argv the runner answers to. The plugin invokes it with no extra args
  // and supplies all config via env. Default assumes a `playwright-runner`
  // entry on PATH inside the service.
  readonly command?: readonly string[];
}

const ARTIFACT_DEFAULTS: ArtifactDefaults = {
  subdir: 'deckbake',
  ext: 'webm',
};

interface ResolvedPair {
  readonly host: string;
  readonly container: string;
}

export function playwrightBdd(opts: PlaywrightBddOptions): DeckbakePlugin {
  const command = opts.command ?? ['playwright-runner'];

  return {
    name: 'recipe-playwright-bdd',
    kind: 'playwright-bdd',
    // Provisional — Phase 10 (proper redesign) may surface a missing
    // capability name (e.g. bind-mount-translation). Today the recipe's
    // only driver interaction is ctx.exec with env vars.
    capabilities: { requires: ['exec'] },
    validate(recipe, ctx) {
      const featuresDir = resolvePair(
        opts.featuresDir,
        'features',
        ctx.deck.dir,
      );
      const stepsDir = resolvePair(opts.stepsDir, 'steps', ctx.deck.dir);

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
        const filePath = join(featuresDir.host, feature as string);
        if (!existsSync(filePath)) {
          issues.push(
            `recipe.playwright-bdd.feature: file not found (${filePath})`,
          );
        }
      }

      if (!existsSync(stepsDir.host)) {
        issues.push(
          `recipe.playwright-bdd: stepsDir not found (${stepsDir.host})`,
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
          for (const [k, v] of Object.entries(
            recipeEnv as Record<string, unknown>,
          )) {
            if (typeof v !== 'string') {
              issues.push(`recipe.playwright-bdd.env.${k}: expected a string`);
            }
            if (k.startsWith('DECKBAKE_')) {
              issues.push(
                `recipe.playwright-bdd.env.${k}: reserved prefix DECKBAKE_*`,
              );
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
    async record(ctx, recipe) {
      const start = Date.now();
      const featuresDir = resolvePair(
        opts.featuresDir,
        'features',
        ctx.deck.dir,
      );
      const stepsDir = resolvePair(opts.stepsDir, 'steps', ctx.deck.dir);
      const outDir = resolvePair(
        opts.outDir,
        join('.deckbake', 'playwright-out'),
        ctx.deck.dir,
      );

      const tag = deriveTag(recipe);
      const artifactPath = ctx.resolveArtifact(recipe, ARTIFACT_DEFAULTS);
      await ctx.mkdirArtifactParent(artifactPath);

      // Ensure host-side outDir exists before exec; compose bind mounts
      // need the dir to exist or docker creates it root-owned.
      const { mkdir } = await import('node:fs/promises');
      await mkdir(outDir.host, { recursive: true });

      let synth: SynthFeatureHandle | undefined;
      const gherkin = recipe.options['gherkin'];
      if (typeof gherkin === 'string' && gherkin.length > 0) {
        synth = await writeSynthFeature({
          featuresDirHost: featuresDir.host,
          tag,
          gherkin,
        });
      }

      const env: Record<string, string> = {
        DECKBAKE_TAG: tag,
        DECKBAKE_OUT_DIR: outDir.container,
        DECKBAKE_FEATURES_DIR: featuresDir.container,
        DECKBAKE_STEPS_DIR: stepsDir.container,
      };
      const recipeEnv = recipe.options['env'] as
        | Record<string, string>
        | undefined;
      if (recipeEnv) Object.assign(env, recipeEnv);

      try {
        await ctx.exec(command, { via: opts.via, env });
      } finally {
        if (synth) await synth.cleanup();
      }

      // Collect outputs. `<tag>.webm` is required; sidecars are best-effort.
      const srcWebm = join(outDir.host, `${tag}.webm`);
      if (!existsSync(srcWebm)) {
        throw new Error(
          `recipe.playwright-bdd: runner produced no ${tag}.webm in ${outDir.host}`,
        );
      }

      const { resolve } = await import('node:path');
      const absArtifact = resolve(process.cwd(), artifactPath);
      await copyFile(srcWebm, absArtifact);
      const sizeBytes = (await stat(absArtifact)).size;

      // Sidecars land next to the artifact (same stem, different ext).
      const artifactStem = stripExt(absArtifact, '.webm');
      const sidecars = [
        { ext: '.chapters.vtt', src: join(outDir.host, `${tag}.chapters.vtt`) },
        {
          ext: '.timeline.json',
          src: join(outDir.host, `${tag}.timeline.json`),
        },
      ];
      for (const s of sidecars) {
        if (existsSync(s.src)) {
          await copyFile(s.src, `${artifactStem}${s.ext}`);
        }
      }

      return {
        artifact: artifactPath,
        bytes: sizeBytes,
        durationMs: Date.now() - start,
      };
    },
  };
}

export default playwrightBdd;

function resolvePair(
  input: PathPair | undefined,
  defaultRel: string,
  deckDir: string,
): ResolvedPair {
  if (input === undefined) {
    const host = isAbsolute(defaultRel)
      ? defaultRel
      : join(deckDir, defaultRel);
    return { host, container: host };
  }
  if (typeof input === 'string') {
    const host = isAbsolute(input) ? input : join(deckDir, input);
    return { host, container: host };
  }
  const host = isAbsolute(input.host) ? input.host : join(deckDir, input.host);
  return { host, container: input.container };
}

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
