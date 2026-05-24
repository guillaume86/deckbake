import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addAddon, removeAddon } from './headmatter.js';

let workDir = '';
let deckPath = '';

beforeEach(async () => {
  workDir = await mkdtemp(join(tmpdir(), 'deckbake-headmatter-'));
  deckPath = join(workDir, 'slides.md');
});

afterEach(async () => {
  await rm(workDir, { recursive: true, force: true });
});

const DECK_WITH_ADDONS = `---
theme: default
title: Test
addons:
  - '@deckbake/recipe-asciinema'
---

# slide one
`;

const DECK_NO_ADDONS = `---
theme: default
title: Test
---

# slide one
`;

describe('addAddon', () => {
  it('appends to an existing addons: list', async () => {
    await writeFile(deckPath, DECK_WITH_ADDONS);
    const r = await addAddon(deckPath, '@deckbake/recipe-sqlcmd');
    expect(r.changed).toBe(true);
    const text = await readFile(deckPath, 'utf8');
    expect(text).toMatch(/@deckbake\/recipe-asciinema/);
    expect(text).toMatch(/@deckbake\/recipe-sqlcmd/);
    expect(text).toMatch(/# slide one/);
  });

  it('creates addons: when missing', async () => {
    await writeFile(deckPath, DECK_NO_ADDONS);
    const r = await addAddon(deckPath, '@deckbake/recipe-asciinema');
    expect(r.changed).toBe(true);
    const text = await readFile(deckPath, 'utf8');
    expect(text).toMatch(/addons:[\s\S]*@deckbake\/recipe-asciinema/);
  });

  it('is idempotent when the addon is already present', async () => {
    await writeFile(deckPath, DECK_WITH_ADDONS);
    const r = await addAddon(deckPath, '@deckbake/recipe-asciinema');
    expect(r.changed).toBe(false);
  });
});

describe('removeAddon', () => {
  it('removes from the addons: list', async () => {
    await writeFile(deckPath, DECK_WITH_ADDONS);
    const r = await removeAddon(deckPath, '@deckbake/recipe-asciinema');
    expect(r.changed).toBe(true);
    const text = await readFile(deckPath, 'utf8');
    expect(text).not.toMatch(/@deckbake\/recipe-asciinema/);
    expect(text).toMatch(/# slide one/);
  });

  it('drops the addons: key when emptied', async () => {
    await writeFile(deckPath, DECK_WITH_ADDONS);
    await removeAddon(deckPath, '@deckbake/recipe-asciinema');
    const text = await readFile(deckPath, 'utf8');
    expect(text).not.toMatch(/addons:/);
  });

  it('is a no-op when the addon is not listed', async () => {
    await writeFile(deckPath, DECK_WITH_ADDONS);
    const r = await removeAddon(deckPath, '@deckbake/recipe-sqlcmd');
    expect(r.changed).toBe(false);
  });
});
