// Shared "content source" resolution for recipe plugins.
//
// Every recipe takes its content either inline (literal in frontmatter)
// or from an external file. The canonical keys are `inline` and `file`;
// plugins may also accept domain-specific aliases (e.g. asciinema's `tape`,
// playwright-bdd's `gherkin`/`feature`). This module centralises the
// "exactly one of {inline, file}" validation and the deck-relative path
// resolution so each plugin doesn't reimplement them.

import { existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

export interface RecipeSourceSpec {
  // Recipe kind, used to prefix validation messages: `recipe.<kind>`.
  readonly kind: string;
  // Inline content keys, canonical first (e.g. ['inline'] or
  // ['inline', 'gherkin']).
  readonly inlineKeys: readonly string[];
  // External-file keys, canonical first (e.g. ['file', 'tape']).
  readonly fileKeys: readonly string[];
  readonly deckDir: string;
  // Base dir for relative file paths; deck-relative or absolute.
  readonly baseDir: string;
}

export type ResolvedRecipeSource =
  | { readonly mode: 'inline'; readonly key: string; readonly inline: string }
  | { readonly mode: 'file'; readonly key: string; readonly filePath: string };

interface RecipeLike {
  readonly options: Readonly<Record<string, unknown>>;
}

// A key is "present" when its value is a string non-empty after trim. The
// raw (untrimmed) value is preserved for callers that parse it further.
function present(
  options: Readonly<Record<string, unknown>>,
  keys: readonly string[],
): { readonly key: string; readonly value: string }[] {
  const hits: { key: string; value: string }[] = [];
  for (const key of keys) {
    const value = options[key];
    if (typeof value === 'string' && value.trim().length > 0) {
      hits.push({ key, value });
    }
  }
  return hits;
}

function resolveFilePath(spec: RecipeSourceSpec, file: string): string {
  if (isAbsolute(file)) return file;
  const base = isAbsolute(spec.baseDir)
    ? spec.baseDir
    : join(spec.deckDir, spec.baseDir);
  return join(base, file);
}

export function validateRecipeSource(
  recipe: RecipeLike,
  spec: RecipeSourceSpec,
): string[] {
  const inlineHits = present(recipe.options, spec.inlineKeys);
  const fileHits = present(recipe.options, spec.fileKeys);
  if (inlineHits.length + fileHits.length !== 1) {
    return [
      `recipe.${spec.kind}: exactly one of {${spec.inlineKeys[0]}, ${spec.fileKeys[0]}} required`,
    ];
  }
  const fileHit = fileHits[0];
  if (fileHit) {
    const path = resolveFilePath(spec, fileHit.value);
    if (!existsSync(path)) {
      return [`recipe.${spec.kind}.${fileHit.key}: file not found (${path})`];
    }
  }
  return [];
}

// Assumes the recipe already passed validateRecipeSource.
export function resolveRecipeSource(
  recipe: RecipeLike,
  spec: RecipeSourceSpec,
): ResolvedRecipeSource {
  const inlineHit = present(recipe.options, spec.inlineKeys)[0];
  if (inlineHit) {
    return { mode: 'inline', key: inlineHit.key, inline: inlineHit.value };
  }
  const fileHit = present(recipe.options, spec.fileKeys)[0]!;
  return {
    mode: 'file',
    key: fileHit.key,
    filePath: resolveFilePath(spec, fileHit.value),
  };
}
