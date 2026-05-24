// Bundled playwright config for the @deckbake/recipe-playwright-bdd
// runner image. Paths are container-fixed; the recipe's compose override
// bind-mounts host paths into them.

import { defineConfig } from '@playwright/test';
import { defineBddConfig } from 'playwright-bdd';

const testDir = defineBddConfig({
  features: '/work/features/**/*.feature',
  steps: '/work/steps/**/*.ts',
});

export default defineConfig({
  testDir,
  timeout: 120_000,
  use: {
    video: 'on',
    headless: true,
  },
  reporter: 'list',
});
