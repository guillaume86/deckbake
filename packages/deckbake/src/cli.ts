#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  createLogger,
  type DeckbakeConfig,
  type DeckbakeConfigInput,
  type DeckbakePlugin,
  loadAddonPlugins,
  parseDeck,
  runBuild,
} from '@deckbake/core';
import local from '@deckbake/driver-local';
import { createJiti } from 'jiti';

const HELP = `deckbake <command> [options]

commands:
  build           parse the deck and dispatch recipes

build options:
  --execute       actually record artefacts (default: dry-run)
  --keep-up, -k   skip teardown (e.g. 'docker compose down') for debugging
  --deck <path>   path to slides.md (default: slides.md)
  --config <path> path to deckbake.config.ts (optional; addons-only when absent)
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
  // --config is only fatal if the user explicitly named one; without the
  // flag, a missing default file is fine and we run in addons-only mode.
  const configFlag = values.config;
  const configPath = absolutize(cwd, configFlag ?? 'deckbake.config.ts');
  const configFound = existsSync(configPath);
  if (configFlag && !configFound) {
    process.stderr.write(`deckbake: config not found at ${configPath}\n`);
    return 2;
  }
  const config: DeckbakeConfig = configFound
    ? await loadConfig(configPath)
    : { plugins: [] };
  const deckPath = absolutize(cwd, values.deck ?? config.deck ?? 'slides.md');
  if (!existsSync(deckPath)) {
    process.stderr.write(`deckbake: deck not found at ${deckPath}\n`);
    return 2;
  }

  const logger = createLogger();

  // Resolve addons from slides.md headmatter, dynamic-load the auto-wireable
  // ones, and merge with the explicit config.plugins (explicit wins).
  const deck = await parseDeck(deckPath);
  const headAddons = readAddons(deck.headmatter);
  const explicitKinds = new Set(
    config.plugins
      .map((p) => p.kind)
      .filter((k): k is string => typeof k === 'string'),
  );
  const addonPlugins = await loadAddonPlugins({
    deckDir: deck.dir,
    addons: headAddons,
    explicitKinds,
    logger,
  });

  const merged: DeckbakePlugin[] = [...config.plugins, ...addonPlugins];

  // Implicit local driver: if nothing in the merged list publishes any
  // capability, register driver-local automatically so recipes have an
  // 'exec' / 'interactive-shell' service to bind to.
  const hasProvider = merged.some(
    (p) => (p.capabilities?.provides ?? []).length > 0,
  );
  const finalPlugins = hasProvider ? merged : [local(), ...merged];

  const finalConfig: DeckbakeConfig = { ...config, plugins: finalPlugins };
  const result = await runBuild(finalConfig, deckPath, {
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

function readAddons(headmatter: Readonly<Record<string, unknown>>): string[] {
  const raw = headmatter['addons'];
  if (!Array.isArray(raw)) return [];
  return raw.filter((x): x is string => typeof x === 'string');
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
