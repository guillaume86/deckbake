#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { scaffold } from './index.js';

const HELP = `create-deckbake [options] <dir>

Scaffold a new Slidev project pre-wired with deckbake. Runs
'pnpm create slidev@latest <dir>' (or your detected package manager's
equivalent), then 'deckbake init' inside the result.

Usage:
  pnpm create deckbake my-deck
  npm create deckbake@latest my-deck
  yarn create deckbake my-deck

options:
  --pm <name>     force a package manager (pnpm|npm|yarn|bun)
  -h, --help      show this help
`;

async function main(): Promise<number> {
  const { positionals, values } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      pm: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) {
    process.stdout.write(HELP);
    return 0;
  }
  const dir = positionals[0];
  if (!dir) {
    process.stderr.write(`create-deckbake: missing <dir>\n${HELP}`);
    return 2;
  }
  const pm = values.pm;
  if (
    pm !== undefined &&
    pm !== 'pnpm' &&
    pm !== 'npm' &&
    pm !== 'yarn' &&
    pm !== 'bun'
  ) {
    process.stderr.write(
      `create-deckbake: --pm must be one of pnpm|npm|yarn|bun (got '${pm}')\n`,
    );
    return 2;
  }
  await scaffold({ dir, ...(pm ? { pm } : {}) });
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    process.stderr.write(`create-deckbake: ${msg}\n`);
    process.exit(1);
  });
