import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type RecipeSourceSpec,
  resolveRecipeSource,
  validateRecipeSource,
} from './recipe-source.js';

let deckDir: string;

beforeAll(() => {
  deckDir = mkdtempSync(join(tmpdir(), 'deckbake-source-'));
  mkdirSync(join(deckDir, 'recipes'), { recursive: true });
});

afterAll(() => {
  rmSync(deckDir, { recursive: true, force: true });
});

// asciinema-shaped spec: canonical `file` + alias `tape`.
function spec(over: Partial<RecipeSourceSpec> = {}): RecipeSourceSpec {
  return {
    kind: 'asciinema',
    inlineKeys: ['inline'],
    fileKeys: ['file', 'tape'],
    deckDir,
    baseDir: 'recipes',
    ...over,
  };
}

describe('validateRecipeSource', () => {
  it('flags when neither inline nor file is given', () => {
    expect(validateRecipeSource({ options: {} }, spec())).toEqual([
      'recipe.asciinema: exactly one of {inline, file} required',
    ]);
  });

  it('flags when both inline and a file key are given', () => {
    expect(
      validateRecipeSource(
        { options: { inline: 'echo hi', tape: 'hello.sh' } },
        spec(),
      ),
    ).toEqual(['recipe.asciinema: exactly one of {inline, file} required']);
  });

  it('flags when a canonical key and its alias are both given', () => {
    expect(
      validateRecipeSource(
        { options: { file: 'hello.sh', tape: 'hello.sh' } },
        spec(),
      ),
    ).toEqual(['recipe.asciinema: exactly one of {inline, file} required']);
  });

  it('passes for inline only', () => {
    expect(
      validateRecipeSource({ options: { inline: 'echo hi' } }, spec()),
    ).toEqual([]);
  });

  it('treats whitespace-only inline as absent', () => {
    expect(
      validateRecipeSource({ options: { inline: '   \n' } }, spec()),
    ).toEqual(['recipe.asciinema: exactly one of {inline, file} required']);
  });

  it('reports the actual key used when a file is not found', () => {
    const issues = validateRecipeSource(
      { options: { tape: 'nope.sh' } },
      spec(),
    );
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatch(/^recipe\.asciinema\.tape: file not found \(/);
  });

  it('passes when an aliased file exists', () => {
    writeFileSync(join(deckDir, 'recipes', 'hello.sh'), 'echo hi');
    expect(
      validateRecipeSource({ options: { tape: 'hello.sh' } }, spec()),
    ).toEqual([]);
  });
});

describe('resolveRecipeSource', () => {
  it('returns inline mode with the raw, untrimmed value', () => {
    expect(
      resolveRecipeSource({ options: { inline: '  echo hi\n' } }, spec()),
    ).toEqual({ mode: 'inline', key: 'inline', inline: '  echo hi\n' });
  });

  it('resolves an aliased relative file against baseDir', () => {
    const src = resolveRecipeSource({ options: { tape: 'hello.sh' } }, spec());
    expect(src.mode).toBe('file');
    expect(src).toMatchObject({ mode: 'file', key: 'tape' });
    expect((src as { filePath: string }).filePath).toBe(
      join(deckDir, 'recipes', 'hello.sh'),
    );
  });

  it('prefers the canonical inline key when listed first', () => {
    const bddSpec = spec({
      kind: 'playwright-bdd',
      inlineKeys: ['inline', 'gherkin'],
      fileKeys: ['file', 'feature'],
    });
    const src = resolveRecipeSource(
      { options: { gherkin: 'Feature: x' } },
      bddSpec,
    );
    expect(src).toEqual({
      mode: 'inline',
      key: 'gherkin',
      inline: 'Feature: x',
    });
  });
});
