import { existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import type { ArtifactDefaults, DeckbakePlugin } from '@deckbake/core';

export interface AsciinemaOptions {
  readonly via: string;
  readonly tapesDir?: string;
}

const ARTIFACT_DEFAULTS: ArtifactDefaults = { subdir: 'casts', ext: 'cast' };

export function asciinema(opts: AsciinemaOptions): DeckbakePlugin {
  const tapesDir = opts.tapesDir ?? 'tapes';
  return {
    name: 'recipe-asciinema',
    kind: 'asciinema',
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
      const start = Date.now();
      const tape = recipe.options['tape'] as string;
      const tapePath = resolveTape(ctx.deck.dir, tapesDir, tape);
      const castPath = ctx.resolveArtifact(recipe, ARTIFACT_DEFAULTS);
      await ctx.mkdirArtifactParent(castPath);
      await ctx.exec(
        [
          'asciinema-automation',
          '--timeout',
          '600',
          '--asciinema-arguments',
          '--overwrite --cols 100 --rows 30',
          tapePath,
          castPath,
        ],
        { via: opts.via },
      );
      return {
        artifact: castPath,
        bytes: 0,
        durationMs: Date.now() - start,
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
