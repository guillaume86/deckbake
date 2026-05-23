import { defineConfig } from '@playwright/test';
import { defineBddConfig } from 'playwright-bdd';

// Features and step impls live outside this image — they're mounted in
// by the consumer's compose.yaml at the paths the plugin exports via env.
const featuresDir = process.env.DECKBAKE_FEATURES_DIR ?? '/work/features';
const stepsDir = process.env.DECKBAKE_STEPS_DIR ?? '/work/steps';

const testDir = defineBddConfig({
  features: `${featuresDir}/**/*.feature`,
  steps: `${stepsDir}/**/*.ts`,
});

export default defineConfig({
  testDir,
  // Generous timeout — first run downloads browsers / does codegen.
  timeout: 120_000,
  use: {
    video: 'on',
    headless: true,
  },
  reporter: 'list',
});
