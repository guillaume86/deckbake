import type { Recipe } from './types.js';

export function extractRecipe(raw: unknown): Recipe | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('recipe: expected an object with one kind key');
  }

  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length === 0) return null;
  if (entries.length !== 1) {
    throw new Error(
      `recipe: expected exactly one kind key, got ${entries.length} (${entries.map(([k]) => k).join(', ')})`,
    );
  }

  const entry = entries[0];
  if (!entry) return null;
  const [kind, kindValue] = entry;
  if (
    typeof kindValue !== 'object' ||
    kindValue === null ||
    Array.isArray(kindValue)
  ) {
    throw new Error(`recipe.${kind}: expected an options object`);
  }

  const { artifact, ...rest } = kindValue as Record<string, unknown>;
  if (artifact !== undefined && typeof artifact !== 'string') {
    throw new Error(`recipe.${kind}.artifact: expected a string`);
  }

  return {
    kind,
    options: rest,
    ...(typeof artifact === 'string' ? { artifact } : {}),
  };
}
