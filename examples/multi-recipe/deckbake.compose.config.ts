import compose from '@deckbake/driver-compose';
import asciinema from '@deckbake/recipe-asciinema';
import playwrightBdd from '@deckbake/recipe-playwright-bdd';
import sqlcmd from '@deckbake/recipe-sqlcmd';
import { defineConfig } from 'deckbake';

export default defineConfig({
  plugins: [
    compose({
      // Paths in driver-compose options resolve relative to deck.dir
      // (where slides.md lives — the example root since Phase 8).
      file: 'compose.yaml',
      services: ['mssql', 'web', 'recorder', 'playwright'],
      project: 'deckbake-multi-recipe',
      build: process.env.DECKBAKE_BUILD === '1',
      // recipe-asciinema emits absolute host tape paths; the driver
      // rewrites them to container paths via this table. Must mirror the
      // recorder service's `volumes:` declaration in compose.yaml.
      mounts: [
        {
          host: 'recipes',
          container: '/repo/examples/multi-recipe/recipes',
        },
      ],
    }),
    asciinema({ via: 'compose:recorder' }),
    sqlcmd({ via: 'compose:mssql' }),
    playwrightBdd({
      via: 'compose:playwright',
      // Plugin invokes the runner's entrypoint. Image baked it into /work.
      command: ['/work/entrypoint.sh'],
      featuresDir: { host: 'features', container: '/work/features' },
      stepsDir: { host: 'steps', container: '/work/steps' },
      // outDir.host is relative to deck.dir; the compose mount bridges
      // it to /out inside the container.
      outDir: {
        host: '.deckbake/playwright-out',
        container: '/out',
      },
    }),
  ],
});
