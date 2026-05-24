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
      // No `playwright` in the services list: it's injected via the
      // recipe-written .deckbake/playwright-bdd.compose.yaml override,
      // which driver-compose auto-discovers (`compose-overrides`
      // capability — Phase 10).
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
    // Phase 10: minimal config. The recipe handles its own image build,
    // compose service injection, bind mounts, and entrypoint.
    playwrightBdd({ via: 'compose:playwright' }),
  ],
});
