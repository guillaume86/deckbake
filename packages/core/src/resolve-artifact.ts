import { posix } from 'node:path';
import type { ArtifactDefaults, Deck, Recipe } from './types.js';

export function resolveArtifact(
  recipe: Recipe,
  deck: Deck,
  slideTitle: string,
  defaults: ArtifactDefaults,
): string {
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
