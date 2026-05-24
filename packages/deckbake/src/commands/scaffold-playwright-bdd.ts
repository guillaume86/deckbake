// `deckbake add playwright-bdd` recipe-specific scaffolding.
//
// Phase 10's recipe needs more disk structure than the generic
// add-recipe flow gives it: a workspace npm project under
// `recipes/steps/`, a sample feature, a `.gitignore` entry, and a
// no-playwright-service `compose.yaml` stub. This module owns those
// edits; the generic add() in add.ts calls it as a post-install hook
// when the package name matches.

import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { addAddon } from '../headmatter.js';
import { detectPm } from '../pm.js';

export interface ScaffoldOptions {
  readonly projectDir: string;
  readonly deckPath: string;
  readonly withExample: boolean;
  readonly silent?: boolean;
}

export interface ScaffoldResult {
  readonly created: readonly string[];
  readonly skipped: readonly string[];
}

const STEPS_PACKAGE_JSON = JSON.stringify(
  {
    name: 'deckbake-steps',
    private: true,
    version: '0.0.0',
    type: 'module',
    description:
      'Step impls + runtime deps for @deckbake/recipe-playwright-bdd. The recipe stages this package.json into its container build context; host install gives the IDE its types.',
    dependencies: {
      '@cucumber/cucumber': '^11.0.0',
      '@playwright/test': '^1.49.0',
      'playwright-bdd': '^8.5.1',
    },
  },
  null,
  2,
);

const SAMPLE_FEATURE = `@landing
Feature: landing page

  Scenario: visit the landing page
    Given I open the URL "http://web"
    Then I see "Hello"
`;

const SAMPLE_STEPS = `import { expect } from '@playwright/test';
import { createBdd } from 'playwright-bdd';

const { Given, Then } = createBdd();

Given('I open the URL {string}', async ({ page }, url: string) => {
  await page.goto(url);
});

Then('I see {string}', async ({ page }, text: string) => {
  await expect(page.getByText(text)).toBeVisible();
});
`;

const COMPOSE_STUB = `# Consumer-side compose.yaml. The playwright service is auto-injected
# by @deckbake/recipe-playwright-bdd via an override file under .deckbake/.
# Add any services your steps need to reach (a web app, a DB, etc.).
services: {}
`;

const EXAMPLE_SLIDE = `
---
title: landing
recipe:
  playwright-bdd:
    feature: landing.feature
---

# Landing

<BrowserCast src="/deckbake/landing.webm" />
`;

function log(opts: ScaffoldOptions, msg: string): void {
  if (!opts.silent) process.stdout.write(`${msg}\n`);
}

async function writeIfAbsent(
  filePath: string,
  contents: string,
  results: { created: string[]; skipped: string[] },
): Promise<void> {
  if (existsSync(filePath)) {
    results.skipped.push(filePath);
    return;
  }
  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, contents, 'utf8');
  results.created.push(filePath);
}

async function ensureGitignore(projectDir: string): Promise<boolean> {
  const path = join(projectDir, '.gitignore');
  const line = '.deckbake/';
  if (!existsSync(path)) {
    await writeFile(path, `${line}\n`, 'utf8');
    return true;
  }
  const text = await readFile(path, 'utf8');
  if (text.split(/\r?\n/).some((l) => l.trim() === line)) return false;
  const sep = text.endsWith('\n') ? '' : '\n';
  await writeFile(path, `${text}${sep}${line}\n`, 'utf8');
  return true;
}

async function ensurePnpmWorkspace(projectDir: string): Promise<boolean> {
  // Only meaningful for pnpm projects. Detection is best-effort; we don't
  // create a workspace file in non-pnpm projects (npm/yarn use different
  // mechanisms — consumer can wire it up themselves if needed).
  if (detectPm(projectDir) !== 'pnpm') return false;
  const path = join(projectDir, 'pnpm-workspace.yaml');
  const entry = 'recipes/steps';
  if (!existsSync(path)) {
    const initial = `packages:\n  - ${entry}\n`;
    await writeFile(path, initial, 'utf8');
    return true;
  }
  const text = await readFile(path, 'utf8');
  if (text.includes(entry)) return false;
  // Naive append under `packages:`. If the file is structured differently
  // (which is rare), the consumer fixes it up.
  const idx = text.indexOf('packages:');
  if (idx === -1) {
    // No packages: key — append the canonical block.
    const sep = text.endsWith('\n') ? '' : '\n';
    await writeFile(path, `${text}${sep}packages:\n  - ${entry}\n`, 'utf8');
    return true;
  }
  // Insert after the `packages:` line.
  const lineEnd = text.indexOf('\n', idx);
  const insertAt = lineEnd === -1 ? text.length : lineEnd + 1;
  const next = `${text.slice(0, insertAt)}  - ${entry}\n${text.slice(insertAt)}`;
  await writeFile(path, next, 'utf8');
  return true;
}

async function appendExampleSlide(deckPath: string): Promise<boolean> {
  const text = await readFile(deckPath, 'utf8');
  if (text.includes('recipe:\n  playwright-bdd:')) return false;
  const sep = text.endsWith('\n') ? '' : '\n';
  await writeFile(deckPath, `${text}${sep}${EXAMPLE_SLIDE}`, 'utf8');
  return true;
}

export async function scaffoldPlaywrightBdd(
  opts: ScaffoldOptions,
): Promise<ScaffoldResult> {
  const results: { created: string[]; skipped: string[] } = {
    created: [],
    skipped: [],
  };

  // recipes/steps/ — workspace npm project for step impls + runtime deps.
  await writeIfAbsent(
    join(opts.projectDir, 'recipes', 'steps', 'package.json'),
    STEPS_PACKAGE_JSON,
    results,
  );
  await writeIfAbsent(
    join(opts.projectDir, 'recipes', 'steps', 'landing.steps.ts'),
    SAMPLE_STEPS,
    results,
  );

  // recipes/<feature>.feature — sample tagged @landing.
  await writeIfAbsent(
    join(opts.projectDir, 'recipes', 'landing.feature'),
    SAMPLE_FEATURE,
    results,
  );

  // compose.yaml — stub if absent. The recipe injects the playwright
  // service via .deckbake/ override; the consumer's main compose.yaml
  // covers any other services they need.
  await writeIfAbsent(
    join(opts.projectDir, 'compose.yaml'),
    COMPOSE_STUB,
    results,
  );

  // .gitignore — append .deckbake/ if missing.
  if (await ensureGitignore(opts.projectDir)) {
    results.created.push(join(opts.projectDir, '.gitignore'));
    log(opts, "==> added '.deckbake/' to .gitignore");
  }

  // pnpm-workspace.yaml — add recipes/steps if pnpm detected.
  if (await ensurePnpmWorkspace(opts.projectDir)) {
    results.created.push(join(opts.projectDir, 'pnpm-workspace.yaml'));
    log(opts, "==> added 'recipes/steps' to pnpm-workspace.yaml");
  }

  // slides.md addons + example slide.
  const r = await addAddon(opts.deckPath, '@deckbake/recipe-playwright-bdd');
  if (r.changed) {
    log(
      opts,
      "==> added '@deckbake/recipe-playwright-bdd' to slides.md addons:",
    );
  }
  if (opts.withExample && (await appendExampleSlide(opts.deckPath))) {
    log(opts, '==> appended example playwright-bdd slide to the deck');
  }

  return results;
}
