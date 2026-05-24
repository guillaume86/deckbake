import { existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { runTape } from '@deckbake/cast-recorder';
import type { ArtifactDefaults, DeckbakePlugin } from '@deckbake/core';

export interface AsciinemaOptions {
  readonly via: string;
  readonly tapesDir?: string;
  // PTY size for the recording. Defaults match the old asciinema v2 flags
  // (`--cols 100 --rows 30`) the Phase 1 plugin shelled out to.
  readonly cols?: number;
  readonly rows?: number;
  // Shell to spawn inside the (optional) interactive-shell prefix.
  // Defaults to bash.
  readonly shell?: string;
  // Per-`#$ expect` timeout (ms). Mirrors asciinema-automation's --timeout.
  readonly expectTimeoutMs?: number;
}

const ARTIFACT_DEFAULTS: ArtifactDefaults = {
  subdir: 'deckbake',
  ext: 'cast',
};

export function asciinema(opts: AsciinemaOptions): DeckbakePlugin {
  const tapesDir = opts.tapesDir ?? 'recipes';
  return {
    name: 'recipe-asciinema',
    kind: 'asciinema',
    capabilities: { requires: ['exec', 'interactive-shell'] },
    validate(recipe, ctx) {
      const tape = recipe.options['tape'];
      if (typeof tape !== 'string' || tape.length === 0) {
        return ['recipe.asciinema.tape: required string'];
      }
      const tapePath = resolveTape(ctx.deck.dir, tapesDir, tape);
      if (!existsSync(tapePath)) {
        return [`recipe.asciinema.tape: file not found (${tapePath})`];
      }
      return [];
    },
    async record(ctx, recipe) {
      const tape = recipe.options['tape'] as string;
      const tapePath = resolveTape(ctx.deck.dir, tapesDir, tape);
      const castPath = ctx.resolveArtifact(recipe, ARTIFACT_DEFAULTS);
      await ctx.mkdirArtifactParent(castPath);

      const service = ctx.services.require(opts.via);
      const prefix = service.interactiveShellPrefix ?? [];
      const shell = opts.shell ?? 'bash';
      const shellCmd = [...prefix, shell];

      const result = await runTape({
        tapePath,
        castPath,
        shellCmd,
        cols: opts.cols ?? 100,
        rows: opts.rows ?? 30,
        expectTimeoutMs: opts.expectTimeoutMs ?? 600_000,
      });

      return {
        artifact: result.castPath,
        bytes: result.bytes,
        durationMs: result.durationMs,
      };
    },
  };
}

export default asciinema;

function resolveTape(deckDir: string, tapesDir: string, tape: string): string {
  if (isAbsolute(tape)) return tape;
  const base = isAbsolute(tapesDir) ? tapesDir : join(deckDir, tapesDir);
  return join(base, tape);
}
