import compose from '@deckbake/driver-compose';
import asciinema from '@deckbake/recipe-asciinema';
import { defineConfig } from 'deckbake';

export default defineConfig({
  plugins: [
    compose({
      // Paths in driver-compose options resolve relative to the deck's
      // dir (where slides.md lives). compose.yaml sits at the project
      // root next to this config.
      file: 'compose.yaml',
      services: ['recorder'],
      // Pin the project name. defaultProjectName(deck.dir) would give
      // 'deckbake-walking-skeleton' here, but pinning protects against
      // workspace-level naming changes.
      project: 'deckbake-walking-skeleton',
      build: process.env.DECKBAKE_BUILD === '1',
      // recipe-asciinema emits absolute host tape paths. The driver
      // rewrites them to container paths using this table, which must
      // mirror the compose.yaml `volumes:` declarations.
      mounts: [
        {
          host: 'recipes',
          container: '/repo/examples/walking-skeleton/recipes',
        },
      ],
    }),
    asciinema({ via: 'compose:recorder' }),
  ],
});
