import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseDeck } from './parser.js';

let workDir = '';
const decks: string[] = [];

beforeEach(async () => {
  workDir = await mkdtemp(join(tmpdir(), 'deckbake-parser-'));
});

afterEach(async () => {
  decks.length = 0;
  await rm(workDir, { recursive: true, force: true });
});

async function writeDeck(content: string): Promise<string> {
  const file = join(workDir, `deck-${decks.length + 1}.md`);
  await writeFile(file, content, 'utf8');
  decks.push(file);
  return file;
}

describe('parseDeck', () => {
  it('parses headmatter and per-slide frontmatter', async () => {
    const path = await writeDeck(`---
theme: default
addons:
  - '@deckbake/recipe-asciinema'
---

# Welcome

intro slide

---
title: terminal demo
recipe:
  asciinema:
    tape: hello.sh
    artifact: hello.cast
---

# A terminal demo

<AsciinemaCast src="/casts/hello.cast" />
`);

    const deck = await parseDeck(path);
    expect(deck.path).toBe(path);
    expect(deck.dir.length).toBeGreaterThan(0);
    expect(deck.headmatter.theme).toBe('default');
    expect(deck.slides).toHaveLength(2);

    const intro = deck.slides[0];
    expect(intro?.recipe).toBeNull();

    const demo = deck.slides[1];
    expect(demo?.title).toBe('terminal demo');
    expect(demo?.recipe).toEqual({
      kind: 'asciinema',
      options: { tape: 'hello.sh' },
      artifact: 'hello.cast',
    });
  });

  it('marks hidden slides', async () => {
    const path = await writeDeck(`---
hide: true
---

# Hidden
`);
    const deck = await parseDeck(path);
    expect(deck.slides[0]?.hidden).toBe(true);
  });

  it('defaults publicDir and outDir', async () => {
    const path = await writeDeck(`# Solo slide\n`);
    const deck = await parseDeck(path);
    expect(deck.publicDir).toBe('slides/public');
    expect(deck.outDir).toBe('out');
  });
});
