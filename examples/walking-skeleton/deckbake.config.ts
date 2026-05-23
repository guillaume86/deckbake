import local from '@deckbake/driver-local';
import asciinema from '@deckbake/recipe-asciinema';
import { defineConfig } from 'deckbake';

export default defineConfig({
  deck: 'slides/slides.md',
  plugins: [local(), asciinema({ via: 'local:host', tapesDir: 'tapes' })],
});
