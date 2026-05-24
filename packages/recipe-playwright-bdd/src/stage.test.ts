import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resolvePaths, stageRunner } from './stage.js';

let deckDir = '';

beforeEach(async () => {
  deckDir = await mkdtemp(join(tmpdir(), 'deckbake-pw-stage-'));
  await mkdir(join(deckDir, 'recipes', 'steps'), { recursive: true });
  await writeFile(
    join(deckDir, 'recipes', 'steps', 'package.json'),
    JSON.stringify(
      {
        name: 'test-steps',
        private: true,
        dependencies: {
          '@cucumber/cucumber': '^11.0.0',
          '@playwright/test': '1.49.0',
          'playwright-bdd': '^8.5.1',
        },
      },
      null,
      2,
    ),
  );
});

afterEach(async () => {
  await rm(deckDir, { recursive: true, force: true });
});

describe('stageRunner', () => {
  it('copies the bundled image assets into .deckbake/playwright-runner/', async () => {
    const result = await stageRunner({ deckDir, serviceName: 'playwright' });

    expect(result.buildContextDir).toBe(
      join(deckDir, '.deckbake', 'playwright-runner'),
    );
    expect(existsSync(join(result.buildContextDir, 'Dockerfile'))).toBe(true);
    expect(existsSync(join(result.buildContextDir, 'entrypoint.sh'))).toBe(
      true,
    );
    expect(
      existsSync(join(result.buildContextDir, 'playwright.config.ts')),
    ).toBe(true);
  });

  it('copies the consumer recipes/steps/package.json as the staged package.json', async () => {
    const result = await stageRunner({ deckDir, serviceName: 'playwright' });

    const staged = JSON.parse(
      await readFile(join(result.buildContextDir, 'package.json'), 'utf8'),
    );
    expect(staged.dependencies['playwright-bdd']).toBe('^8.5.1');
    expect(staged.dependencies['@playwright/test']).toBe('1.49.0');
  });

  it('throws a clear error when recipes/steps/package.json is missing', async () => {
    await rm(join(deckDir, 'recipes', 'steps', 'package.json'));
    await expect(
      stageRunner({ deckDir, serviceName: 'playwright' }),
    ).rejects.toThrow(/recipes\/steps\/package\.json missing/);
  });

  it('writes a compose override naming the requested service', async () => {
    const result = await stageRunner({ deckDir, serviceName: 'playwright' });

    expect(result.overridePath).toBe(
      join(deckDir, '.deckbake', 'playwright-bdd.compose.yaml'),
    );
    const yaml = await readFile(result.overridePath, 'utf8');
    expect(yaml).toMatch(/services:/);
    expect(yaml).toMatch(/^ {2}playwright:/m);
    expect(yaml).toMatch(/build:/);
    expect(yaml).toMatch(/context: \.\/\.deckbake\/playwright-runner/);
    expect(yaml).toMatch(/- \.\/recipes:\/work\/features:ro/);
    expect(yaml).toMatch(/- \.\/recipes\/steps:\/work\/steps:ro/);
    expect(yaml).toMatch(/- \.\/\.deckbake\/playwright-out:\/out/);
    expect(yaml).toMatch(/sleep'?\s*,?\s*'?infinity/);
  });

  it('honours a custom serviceName in the compose override', async () => {
    const result = await stageRunner({
      deckDir,
      serviceName: 'my-browser-svc',
    });
    const yaml = await readFile(result.overridePath, 'utf8');
    expect(yaml).toMatch(/^ {2}my-browser-svc:/m);
    expect(yaml).not.toMatch(/^ {2}playwright:/m);
  });

  it('honours custom mounts when supplied', async () => {
    const result = await stageRunner({
      deckDir,
      serviceName: 'playwright',
      featuresMount: { host: './gherkin', container: '/srv/features' },
      stepsMount: { host: './my-steps', container: '/srv/steps' },
      outMount: { host: './tmp/out', container: '/srv/out' },
    });
    const yaml = await readFile(result.overridePath, 'utf8');
    expect(yaml).toMatch(/- \.\/gherkin:\/srv\/features:ro/);
    expect(yaml).toMatch(/- \.\/my-steps:\/srv\/steps:ro/);
    expect(yaml).toMatch(/- \.\/tmp\/out:\/srv\/out/);
  });
});

describe('resolvePaths', () => {
  it('returns convention-pinned host paths under deckDir', () => {
    const p = resolvePaths('/decks/my-deck');
    expect(p.featuresDirHost).toBe(join('/decks/my-deck', 'recipes'));
    expect(p.stepsDirHost).toBe(join('/decks/my-deck', 'recipes', 'steps'));
    expect(p.outDirHost).toBe(
      join('/decks/my-deck', '.deckbake', 'playwright-out'),
    );
    expect(p.synthDirHost).toBe(join('/decks/my-deck', 'recipes', '.synth'));
  });
});
