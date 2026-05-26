import compose from '@deckbake/driver-compose';
import playwrightBdd from '@deckbake/recipe-playwright-bdd';
import { defineConfig } from 'deckbake';

export default defineConfig({
  plugins: [
    compose({
      file: 'compose.yaml',
      services: ['playwright'],
      project: 'deckbake-min-playwright-bdd',
      build: process.env.DECKBAKE_BUILD === '1',
    }),
    playwrightBdd({ via: 'compose:playwright' }),
  ],
});
