import { readFile } from 'node:fs/promises';
import { basename, dirname, extname, resolve } from 'node:path';
import { parse as slidevParse } from '@slidev/parser';
import { extractRecipe } from './extract-recipe.js';
import type { Deck, Slide } from './types.js';

export interface ParseDeckOptions {
  readonly publicDir?: string;
  readonly outDir?: string;
}

export async function parseDeck(
  deckPath: string,
  opts: ParseDeckOptions = {},
): Promise<Deck> {
  const absPath = resolve(deckPath);
  const raw = await readFile(absPath, 'utf8');
  const parsed = await slidevParse(raw, absPath);

  const deckDir = dirname(absPath);
  const name = basename(absPath, extname(absPath));
  const publicDir = opts.publicDir ?? 'public';
  const outDir = opts.outDir ?? 'out';

  const firstFrontmatter = parsed.slides[0]?.frontmatter ?? {};
  const headmatter: Record<string, unknown> = { ...firstFrontmatter };
  delete headmatter['recipe'];

  const slides: Slide[] = parsed.slides.map((source, index) => {
    const { recipe: _ignored, ...frontmatter } = source.frontmatter;
    return {
      index,
      title: source.title ?? `slide-${index + 1}`,
      hidden: source.frontmatter['hide'] === true,
      recipe: extractRecipe(source.frontmatter['recipe']),
      frontmatter,
    };
  });

  return {
    name,
    path: absPath,
    dir: deckDir,
    publicDir,
    outDir,
    slides,
    headmatter,
  };
}
