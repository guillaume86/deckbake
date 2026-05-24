import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { scaffoldPlaywrightBdd } from './scaffold-playwright-bdd.js';

let projectDir = '';

beforeEach(async () => {
  projectDir = await mkdtemp(join(tmpdir(), 'deckbake-pwbdd-scaffold-'));
  // Minimal Slidev-shape: a slides.md file.
  await writeFile(
    join(projectDir, 'slides.md'),
    '---\ntitle: Test\naddons: []\n---\n\n# Test\n',
  );
});

afterEach(async () => {
  await rm(projectDir, { recursive: true, force: true });
});

describe('scaffoldPlaywrightBdd', () => {
  it('writes recipes/steps/package.json with the required devDeps', async () => {
    await scaffoldPlaywrightBdd({
      projectDir,
      deckPath: join(projectDir, 'slides.md'),
      withExample: false,
      silent: true,
    });

    const pkgJsonPath = join(projectDir, 'recipes', 'steps', 'package.json');
    expect(existsSync(pkgJsonPath)).toBe(true);
    const pkg = JSON.parse(await readFile(pkgJsonPath, 'utf8'));
    expect(pkg.dependencies['playwright-bdd']).toMatch(/\^/);
    expect(pkg.dependencies['@playwright/test']).toMatch(/\^/);
    expect(pkg.dependencies['@cucumber/cucumber']).toMatch(/\^/);
  });

  it('writes recipes/steps/landing.steps.ts + recipes/landing.feature', async () => {
    await scaffoldPlaywrightBdd({
      projectDir,
      deckPath: join(projectDir, 'slides.md'),
      withExample: false,
      silent: true,
    });

    expect(
      existsSync(join(projectDir, 'recipes', 'steps', 'landing.steps.ts')),
    ).toBe(true);
    expect(existsSync(join(projectDir, 'recipes', 'landing.feature'))).toBe(
      true,
    );
    const feature = await readFile(
      join(projectDir, 'recipes', 'landing.feature'),
      'utf8',
    );
    expect(feature).toMatch(/@landing/);
  });

  it('writes a compose.yaml stub when absent', async () => {
    await scaffoldPlaywrightBdd({
      projectDir,
      deckPath: join(projectDir, 'slides.md'),
      withExample: false,
      silent: true,
    });

    const compose = await readFile(join(projectDir, 'compose.yaml'), 'utf8');
    expect(compose).toMatch(/services: \{\}/);
    expect(compose).not.toMatch(/playwright:/);
  });

  it('preserves existing compose.yaml when present', async () => {
    const original = 'services:\n  web:\n    image: nginx\n';
    await writeFile(join(projectDir, 'compose.yaml'), original);
    await scaffoldPlaywrightBdd({
      projectDir,
      deckPath: join(projectDir, 'slides.md'),
      withExample: false,
      silent: true,
    });
    const after = await readFile(join(projectDir, 'compose.yaml'), 'utf8');
    expect(after).toBe(original);
  });

  it('appends .deckbake/ to existing .gitignore', async () => {
    await writeFile(join(projectDir, '.gitignore'), 'node_modules/\ndist/\n');
    await scaffoldPlaywrightBdd({
      projectDir,
      deckPath: join(projectDir, 'slides.md'),
      withExample: false,
      silent: true,
    });
    const gi = await readFile(join(projectDir, '.gitignore'), 'utf8');
    expect(gi).toMatch(/^node_modules\/$/m);
    expect(gi).toMatch(/^\.deckbake\/$/m);
  });

  it('creates .gitignore with .deckbake/ when absent', async () => {
    await scaffoldPlaywrightBdd({
      projectDir,
      deckPath: join(projectDir, 'slides.md'),
      withExample: false,
      silent: true,
    });
    const gi = await readFile(join(projectDir, '.gitignore'), 'utf8');
    expect(gi).toMatch(/^\.deckbake\/$/m);
  });

  it("doesn't duplicate the .deckbake/ line if already present", async () => {
    await writeFile(join(projectDir, '.gitignore'), '.deckbake/\n');
    await scaffoldPlaywrightBdd({
      projectDir,
      deckPath: join(projectDir, 'slides.md'),
      withExample: false,
      silent: true,
    });
    const gi = await readFile(join(projectDir, '.gitignore'), 'utf8');
    const matches = gi.match(/\.deckbake\//g) ?? [];
    expect(matches.length).toBe(1);
  });

  it('adds recipes/steps to pnpm-workspace.yaml when pnpm detected via lockfile', async () => {
    await writeFile(join(projectDir, 'pnpm-lock.yaml'), '# fake');
    await scaffoldPlaywrightBdd({
      projectDir,
      deckPath: join(projectDir, 'slides.md'),
      withExample: false,
      silent: true,
    });
    const ws = await readFile(join(projectDir, 'pnpm-workspace.yaml'), 'utf8');
    expect(ws).toMatch(/^packages:/m);
    expect(ws).toMatch(/- recipes\/steps$/m);
  });

  it('skips pnpm-workspace.yaml when pnpm is not detected', async () => {
    // No pnpm-lock.yaml, no npm_config_user_agent in tests → falls back to npm.
    delete process.env['npm_config_user_agent'];
    await writeFile(join(projectDir, 'package-lock.json'), '{}');
    await scaffoldPlaywrightBdd({
      projectDir,
      deckPath: join(projectDir, 'slides.md'),
      withExample: false,
      silent: true,
    });
    expect(existsSync(join(projectDir, 'pnpm-workspace.yaml'))).toBe(false);
  });

  it('adds the addon to slides.md and (when requested) appends an example slide', async () => {
    await scaffoldPlaywrightBdd({
      projectDir,
      deckPath: join(projectDir, 'slides.md'),
      withExample: true,
      silent: true,
    });
    const md = await readFile(join(projectDir, 'slides.md'), 'utf8');
    expect(md).toMatch(/@deckbake\/recipe-playwright-bdd/);
    expect(md).toMatch(/recipe:\n {2}playwright-bdd:/);
    expect(md).toMatch(/feature: landing\.feature/);
    expect(md).toMatch(/<BrowserCast/);
  });

  it("doesn't overwrite an existing landing.feature", async () => {
    await writeFile(
      join(projectDir, 'recipes', 'landing.feature'),
      '@custom\nFeature: pre-existing\n',
    ).catch(async () => {
      const { mkdir } = await import('node:fs/promises');
      await mkdir(join(projectDir, 'recipes'), { recursive: true });
      await writeFile(
        join(projectDir, 'recipes', 'landing.feature'),
        '@custom\nFeature: pre-existing\n',
      );
    });
    // Ensure file exists (the catch above handles the mkdir-first case).
    const { mkdir } = await import('node:fs/promises');
    await mkdir(join(projectDir, 'recipes'), { recursive: true });
    await writeFile(
      join(projectDir, 'recipes', 'landing.feature'),
      '@custom\nFeature: pre-existing\n',
    );

    await scaffoldPlaywrightBdd({
      projectDir,
      deckPath: join(projectDir, 'slides.md'),
      withExample: false,
      silent: true,
    });
    const text = await readFile(
      join(projectDir, 'recipes', 'landing.feature'),
      'utf8',
    );
    expect(text).toMatch(/Feature: pre-existing/);
  });
});
