import type { Logger } from './types.js';

const PREFIX = '[deckbake]';

export function createLogger(): Logger {
  return {
    step(msg) {
      process.stdout.write(`${PREFIX} ${msg}\n`);
    },
    warn(msg) {
      process.stderr.write(`${PREFIX} warn: ${msg}\n`);
    },
    error(msg) {
      process.stderr.write(`${PREFIX} error: ${msg}\n`);
    },
  };
}
