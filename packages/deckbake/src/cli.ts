#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  createLogger,
  type DeckbakeConfig,
  type DeckbakeConfigInput,
  runBuild,
} from '@deckbake/core';
import { createJiti } from 'jiti';

const HELP = `deckbake <command> [options]

commands:
  build           parse the deck and dispatch recipes

build options:
  --execute       actually record artefacts (default: dry-run)
  --keep-up, -k   skip teardown (e.g. 'docker compose down') for debugging
  --deck <path>   path to slides.md (default: slides/slides.md)
  --config <path> path to deckbake.config.ts (default: deckbake.config.ts)
  -h, --help      show this help
`;

async function main(): Promise<number> {
  const { positionals, values } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      execute: { type: 'boolean', default: false },
      'keep-up': { type: 'boolean', short: 'k', default: false },
      deck: { type: 'string' },
      config: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  if (values.help || positionals.length === 0) {
    process.stdout.write(HELP);
    return 0;
  }

  const command = positionals[0];
  if (command !== 'build') {
    process.stderr.write(`deckbake: unknown command '${command}'\n${HELP}`);
    return 2;
  }

  const cwd = process.cwd();
  const configPath = absolutize(cwd, values.config ?? 'deckbake.config.ts');
  if (!existsSync(configPath)) {
    process.stderr.write(`deckbake: config not found at ${configPath}\n`);
    return 2;
  }
  const config = await loadConfig(configPath);
  const deckPath = absolutize(
    cwd,
    values.deck ?? config.deck ?? 'slides/slides.md',
  );
  if (!existsSync(deckPath)) {
    process.stderr.write(`deckbake: deck not found at ${deckPath}\n`);
    return 2;
  }

  const logger = createLogger();
  const result = await runBuild(config, deckPath, {
    execute: Boolean(values.execute),
    keepUp: Boolean(values['keep-up']),
    logger,
  });

  if (result.issues.length > 0) return 1;
  if (result.summary.failed > 0) return 1;
  return 0;
}

async function loadConfig(configPath: string): Promise<DeckbakeConfig> {
  const jiti = createJiti(import.meta.url, { interopDefault: true });
  const mod = (await jiti.import(configPath)) as
    | { default?: DeckbakeConfigInput }
    | DeckbakeConfigInput;
  const input =
    typeof mod === 'object' && mod !== null && 'default' in mod
      ? mod.default
      : (mod as DeckbakeConfigInput);
  if (!input) {
    throw new Error(`deckbake: config at ${configPath} has no default export`);
  }
  return typeof input === 'function' ? await input() : input;
}

function absolutize(cwd: string, p: string): string {
  return isAbsolute(p) ? p : resolve(cwd, p);
}

main()
  .then((code) => process.exit(code))
  .catch((err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    process.stderr.write(`deckbake: ${msg}\n`);
    process.exit(1);
  });
