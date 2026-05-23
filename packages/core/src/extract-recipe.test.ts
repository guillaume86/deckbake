import { describe, expect, it } from 'vitest';
import { extractRecipe } from './extract-recipe.js';

describe('extractRecipe', () => {
  it('returns null when input is missing', () => {
    expect(extractRecipe(undefined)).toBeNull();
    expect(extractRecipe(null)).toBeNull();
  });

  it('returns null on an empty object', () => {
    expect(extractRecipe({})).toBeNull();
  });

  it('lifts kind and options', () => {
    const result = extractRecipe({ asciinema: { tape: 'hello.sh' } });
    expect(result).toEqual({
      kind: 'asciinema',
      options: { tape: 'hello.sh' },
    });
  });

  it('extracts artifact from inside the kind block', () => {
    const result = extractRecipe({
      asciinema: { tape: 'hello.sh', artifact: 'custom.cast' },
    });
    expect(result).toEqual({
      kind: 'asciinema',
      options: { tape: 'hello.sh' },
      artifact: 'custom.cast',
    });
  });

  it('throws when two kind keys are present', () => {
    expect(() => extractRecipe({ asciinema: {}, sqlcmd: {} })).toThrow(
      /exactly one kind key/,
    );
  });

  it('throws when kind value is not an object', () => {
    expect(() => extractRecipe({ asciinema: 'oops' })).toThrow(
      /options object/,
    );
  });

  it('throws when artifact is not a string', () => {
    expect(() =>
      extractRecipe({ asciinema: { tape: 'x', artifact: 42 } }),
    ).toThrow(/artifact: expected a string/);
  });
});
