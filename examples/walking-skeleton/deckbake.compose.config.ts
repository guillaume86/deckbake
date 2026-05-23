import compose from '@deckbake/driver-compose';
import asciinema from '@deckbake/recipe-asciinema';
import { defineConfig } from 'deckbake';

export default defineConfig({
  deck: 'slides/slides.md',
  plugins: [
    compose({
      // Paths in driver-compose options resolve relative to the deck's
      // dir (where slides.md lives), matching recipe-asciinema's tapesDir
      // convention. compose.yaml sits at the example root so it can bind-
      // mount slides/public from a sane relative root, hence '../'.
      file: '../compose.yaml',
      services: ['recorder'],
      // Pin the project name. defaultProjectName(deck.dir) would give
      // 'deckbake-slides' (basename of deck.dir), which collides with any
      // other deck-at-slides/ in the workspace.
      project: 'deckbake-walking-skeleton',
      build: process.env.DECKBAKE_BUILD === '1',
      // recipe-asciinema emits absolute host tape paths. The driver
      // rewrites them to container paths using this table, which must
      // mirror the compose.yaml `volumes:` declarations. Cast paths are
      // emitted relative and resolve via the container's working_dir.
      mounts: [
        {
          host: 'tapes',
          container: '/repo/examples/walking-skeleton/slides/tapes',
        },
      ],
    }),
    asciinema({ via: 'compose:recorder', tapesDir: 'tapes' }),
  ],
});
