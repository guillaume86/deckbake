// Edit slides.md headmatter (the first --- block) by parsing it as YAML,
// mutating the addons: field, and writing it back. Body and other headmatter
// keys are preserved as much as YAML round-trip allows.

import { readFile, writeFile } from 'node:fs/promises';
import yaml from 'js-yaml';

interface HeadmatterEditResult {
  readonly changed: boolean;
}

interface ParsedDeck {
  readonly headBefore: string;
  readonly headObj: Record<string, unknown>;
  readonly body: string;
}

function parseDeckText(text: string): ParsedDeck {
  // Find the leading frontmatter --- block. If absent, treat the whole file
  // as body and synthesize an empty head.
  const fmMatch = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!fmMatch) {
    return { headBefore: '', headObj: {}, body: text };
  }
  const yamlBlock = fmMatch[1] ?? '';
  const headObj = (yaml.load(yamlBlock) ?? {}) as Record<string, unknown>;
  const body = text.slice(fmMatch[0].length);
  return { headBefore: fmMatch[0], headObj, body };
}

function serializeDeck(parsed: ParsedDeck): string {
  const dumped = yaml.dump(parsed.headObj, {
    lineWidth: 1000,
    quotingType: "'",
    forceQuotes: false,
  });
  return `---\n${dumped}---\n${parsed.body}`;
}

export async function addAddon(
  deckPath: string,
  pkgName: string,
): Promise<HeadmatterEditResult> {
  const text = await readFile(deckPath, 'utf8');
  const parsed = parseDeckText(text);
  const current = readAddonsList(parsed.headObj);
  if (current.includes(pkgName)) return { changed: false };
  parsed.headObj['addons'] = [...current, pkgName];
  await writeFile(deckPath, serializeDeck(parsed), 'utf8');
  return { changed: true };
}

export async function removeAddon(
  deckPath: string,
  pkgName: string,
): Promise<HeadmatterEditResult> {
  const text = await readFile(deckPath, 'utf8');
  const parsed = parseDeckText(text);
  const current = readAddonsList(parsed.headObj);
  if (!current.includes(pkgName)) return { changed: false };
  const next = current.filter((a) => a !== pkgName);
  if (next.length === 0) {
    delete parsed.headObj['addons'];
  } else {
    parsed.headObj['addons'] = next;
  }
  await writeFile(deckPath, serializeDeck(parsed), 'utf8');
  return { changed: true };
}

function readAddonsList(head: Record<string, unknown>): string[] {
  const raw = head['addons'];
  if (!Array.isArray(raw)) return [];
  return raw.filter((x): x is string => typeof x === 'string');
}
