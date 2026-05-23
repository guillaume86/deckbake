import { describe, expect, it } from 'vitest';
import { resolveArtifact } from './resolve-artifact.js';
import type { ArtifactDefaults, Deck, Recipe } from './types.js';

const DECK: Deck = {
  name: 'demo',
  path: '/abs/demo/slides.md',
  dir: '/abs/demo',
  publicDir: 'slides/public',
  outDir: 'out',
  slides: [],
  headmatter: {},
};

const CAST: ArtifactDefaults = { subdir: 'casts', ext: 'cast' };

function recipe(extra: Partial<Recipe> = {}): Recipe {
  return { kind: 'whatever', options: {}, ...extra };
}

describe('resolveArtifact', () => {
  it('slugifies the slide title and appends the default ext', () => {
    expect(resolveArtifact(recipe(), DECK, 'Hello World', CAST)).toBe(
      'slides/public/casts/hello-world.cast',
    );
  });

  it('falls back to "untitled" when slug collapses to empty', () => {
    expect(resolveArtifact(recipe(), DECK, '!!!', CAST)).toBe(
      'slides/public/casts/untitled.cast',
    );
  });

  it('honours recipe.artifact verbatim when it has an extension', () => {
    expect(
      resolveArtifact(
        recipe({ artifact: 'custom.cast' }),
        DECK,
        'ignored',
        CAST,
      ),
    ).toBe('slides/public/casts/custom.cast');
  });

  it('appends the default ext when recipe.artifact has none', () => {
    expect(
      resolveArtifact(recipe({ artifact: 'noext' }), DECK, 'ignored', CAST),
    ).toBe('slides/public/casts/noext.cast');
  });

  it('places artifacts under the provided subdir regardless of kind', () => {
    const json: ArtifactDefaults = { subdir: 'sql', ext: 'json' };
    expect(
      resolveArtifact(recipe({ artifact: 'dbs.json' }), DECK, 'ignored', json),
    ).toBe('slides/public/sql/dbs.json');
  });
});
