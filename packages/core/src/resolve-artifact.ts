import { posix } from 'node:path';
import type { Deck, Recipe } from './types.js';

export interface KindDefault {
  readonly subdir: string;
  readonly ext: string;
}

export const DEFAULT_KIND_DEFAULTS: Readonly<Record<string, KindDefault>> = {
  asciinema: { subdir: 'casts', ext: 'cast' },
};

export function resolveArtifact(
  recipe: Recipe,
  deck: Deck,
  slideTitle: string,
  kindDefaults: Readonly<Record<string, KindDefault>> = DEFAULT_KIND_DEFAULTS,
): string {
  const defaults = kindDefaults[recipe.kind];
  if (!defaults) {
    throw new Error(
      `resolveArtifact: no defaults registered for kind '${recipe.kind}'`,
    );
  }

  const name = recipe.artifact ?? `${slugify(slideTitle)}.${defaults.ext}`;
  const filename = name.includes('.') ? name : `${name}.${defaults.ext}`;
  return posix.join(deck.publicDir, defaults.subdir, filename);
}

function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'untitled'
  );
}
