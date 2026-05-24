// recipe-node-script — capture stdout from a Node script and render it
// in Slidev as an ANSI-aware terminal block.
//
// Recipe shape:
//   recipe:
//     node-script:
//       script: hello.mjs           # OR `inline: |` (inline JS body)
//       artifact: hello.txt         # optional; default slugified slide title
//
// Backend: ctx.exec(['node', <path>], { via }) — produces stdout that
// includes ANSI escapes (consumer scripts can use chalk/picocolors). The
// recipe writes the raw bytes to <deck.publicDir>/deckbake/<name>.txt;
// <ScriptOutput> on the Slidev side parses ANSI to styled HTML at render
// time.

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import type { ArtifactDefaults, DeckbakePlugin } from '@deckbake/core';

export interface NodeScriptOptions {
  // Service handle to dispatch `node` against. Defaults to 'local:host';
  // when the implicit local driver is in effect, no via: needs to be
  // configured.
  readonly via?: string;
  readonly scriptsDir?: string;
  // Path to the `node` binary inside the service. Defaults to 'node' on
  // PATH; override for service images that ship node at a non-standard
  // path.
  readonly nodePath?: string;
}

const ARTIFACT_DEFAULTS: ArtifactDefaults = {
  subdir: 'deckbake',
  ext: 'txt',
};

// Inline JS gets written to a synthetic script under .deckbake/synth-scripts/
// before exec, then cleaned up. Mirrors recipe-asciinema's synth-tapes path.
const SYNTH_DIR = '.deckbake/synth-scripts';

export function nodeScript(opts: NodeScriptOptions = {}): DeckbakePlugin {
  const scriptsDir = opts.scriptsDir ?? 'recipes';
  const via = opts.via ?? 'local:host';
  const nodePath = opts.nodePath ?? 'node';

  return {
    name: 'recipe-node-script',
    kind: 'node-script',
    capabilities: { requires: ['exec'] },
    validate(recipe, ctx) {
      const script = recipe.options['script'];
      const inline = recipe.options['inline'];
      const hasScript = typeof script === 'string' && script.length > 0;
      const hasInline = typeof inline === 'string' && inline.length > 0;
      if (hasScript === hasInline) {
        return ['recipe.node-script: exactly one of {script, inline} required'];
      }
      if (hasScript) {
        const scriptPath = resolveScript(
          ctx.deck.dir,
          scriptsDir,
          script as string,
        );
        if (!existsSync(scriptPath)) {
          return [`recipe.node-script.script: file not found (${scriptPath})`];
        }
      }
      return [];
    },
    async record(ctx, recipe) {
      const start = Date.now();
      const artifactPath = ctx.resolveArtifact(recipe, ARTIFACT_DEFAULTS);
      await ctx.mkdirArtifactParent(artifactPath);

      const inline = recipe.options['inline'] as string | undefined;
      let scriptPath: string;
      let synthCleanup: (() => Promise<void>) | undefined;
      if (typeof inline === 'string' && inline.length > 0) {
        const synth = await writeSynthScript(ctx.deck.dir, recipe, inline);
        scriptPath = synth.path;
        synthCleanup = synth.cleanup;
      } else {
        const script = recipe.options['script'] as string;
        scriptPath = resolveScript(ctx.deck.dir, scriptsDir, script);
      }

      try {
        const result = await ctx.exec([nodePath, scriptPath], { via });
        await writeFile(artifactPath, result.stdout, 'utf8');
        const bytes = Buffer.byteLength(result.stdout, 'utf8');
        return {
          artifact: artifactPath,
          bytes,
          durationMs: Date.now() - start,
        };
      } finally {
        if (synthCleanup) await synthCleanup();
      }
    },
  };
}

export default nodeScript;

function resolveScript(
  deckDir: string,
  scriptsDir: string,
  script: string,
): string {
  if (isAbsolute(script)) return script;
  const base = isAbsolute(scriptsDir) ? scriptsDir : join(deckDir, scriptsDir);
  return join(base, script);
}

interface SynthScript {
  readonly path: string;
  cleanup(): Promise<void>;
}

async function writeSynthScript(
  deckDir: string,
  recipe: { artifact?: string; options: Readonly<Record<string, unknown>> },
  content: string,
): Promise<SynthScript> {
  const dir = join(deckDir, SYNTH_DIR);
  await mkdir(dir, { recursive: true });
  const stem =
    recipe.artifact?.replace(/\.(txt|mjs|js)$/i, '') ??
    createHash('sha256').update(content).digest('hex').slice(0, 12);
  const path = join(dir, `${stem}.mjs`);
  await writeFile(path, content, 'utf8');
  return {
    path,
    async cleanup() {
      await rm(path, { force: true });
    },
  };
}
