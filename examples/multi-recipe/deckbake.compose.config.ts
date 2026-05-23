import compose from '@deckbake/driver-compose';
import asciinema from '@deckbake/recipe-asciinema';
import playwrightBdd from '@deckbake/recipe-playwright-bdd';
import sqlcmd from '@deckbake/recipe-sqlcmd';
import { defineConfig } from 'deckbake';

export default defineConfig({
  deck: 'slides/slides.md',
  plugins: [
    compose({
      // Paths in driver-compose options resolve relative to deck.dir
      // (where slides.md lives). compose.yaml sits at the example root,
      // so reach up one level.
      file: '../compose.yaml',
      services: ['mssql', 'web', 'recorder', 'playwright'],
      project: 'deckbake-multi-recipe',
      build: process.env.DECKBAKE_BUILD === '1',
      // recipe-asciinema emits absolute host tape paths; the driver
      // rewrites them to container paths via this table. Must mirror the
      // recorder service's `volumes:` declaration in compose.yaml.
      mounts: [
        {
          host: 'tapes',
          container: '/repo/examples/multi-recipe/slides/tapes',
        },
      ],
    }),
    asciinema({ via: 'compose:recorder', tapesDir: 'tapes' }),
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
        host: '../.deckbake/playwright-out',
        container: '/out',
      },
    }),
  ],
});
