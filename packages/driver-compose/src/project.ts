import { basename } from 'node:path';

// Docker compose project names must match [a-z0-9][a-z0-9_-]*. We
// lowercase, collapse runs of non-allowed chars to '-', then trim
// leading/trailing separators.
export function defaultProjectName(deckDir: string): string {
  const slug = basename(deckDir)
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `deckbake-${slug || 'deck'}`;
}
