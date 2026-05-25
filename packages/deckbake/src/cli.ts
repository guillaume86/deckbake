#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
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
import { runAdd } from './commands/add.js';
import { runInit } from './commands/init.js';
import { runRemove } from './commands/remove.js';

const HELP = `deckbake <command> [options]

commands:
  build               parse the deck and dispatch recipes
  init                adopt deckbake into an existing Slidev project
  add <name>          install a plugin and wire it into the deck
  remove <name>       reverse 'deckbake add'

build options:
  --dry-run, -n       parse + validate the deck without running recipes
                      (no Docker, no IO; useful as a CI gate)
  --keep-up, -k       skip teardown (e.g. 'docker compose down') for debugging
  --fail-fast         stop at the first recipe failure (default: keep going,
                      report every failure in the summary)
  --deck <path>       path to slides.md (default: slides.md)
  --config <path>     path to deckbake.config.ts (optional; addons-only when absent)

add / init options:
  --no-example        skip appending an example slide

  -h, --help          show this help
`;

/**
 * Load `<cwd>/.env` into `process.env` for keys not already set. docker
 * compose reads .env on its own for compose-file substitution, but the
 * deckbake CLI (Node) doesn't — recipes that forward host env to spawned
 * containers (e.g. `MPLEO_SA_PASSWORD` → the playwright container) need
 * the var to be in `process.env` at deckbake-invocation time, not just in
 * the .env file. This closes that gap so users don't have to `source .env`
 * by hand. Existing env wins (POSIX precedence), so CI overrides still work.
 */
function loadDotenv(cwd: string): void {
  const envPath = resolve(cwd, '.env');
  if (!existsSync(envPath)) return;
  let content: string;
  try {
    content = readFileSync(envPath, 'utf8');
  } catch {
    return;
  }
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!key || process.env[key] !== undefined) continue;
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

async function main(): Promise<number> {
  loadDotenv(process.cwd());
  const { positionals, values } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      'dry-run': { type: 'boolean', short: 'n', default: false },
      'keep-up': { type: 'boolean', short: 'k', default: false },
      'fail-fast': { type: 'boolean', default: false },
      deck: { type: 'string' },
      config: { type: 'string' },
      example: { type: 'boolean', default: true },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  if (values.help || positionals.length === 0) {
    process.stdout.write(HELP);
    return 0;
  }

  const command = positionals[0];
  const cwd = process.cwd();
  const deckPath = absolutize(cwd, values.deck ?? 'slides.md');

  switch (command) {
    case 'build':
      return runBuildCommand(cwd, deckPath, values);
    case 'add':
      return runAddCommand(cwd, deckPath, positionals, values);
    case 'remove':
      return runRemoveCommand(cwd, deckPath, positionals);
    case 'init':
      return runInitCommand(cwd, deckPath, values);
    default:
      process.stderr.write(`deckbake: unknown command '${command}'\n${HELP}`);
      return 2;
  }
}

async function runBuildCommand(
  cwd: string,
  initialDeckPath: string,
  values: {
    'dry-run'?: boolean;
    'keep-up'?: boolean;
    'fail-fast'?: boolean;
    config?: string | undefined;
  },
): Promise<number> {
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
  // config.deck (if set) takes precedence over the global default, but a
  // user-supplied --deck (already in initialDeckPath when not the default)
  // wins over both. parseArgs gives us only the literal flag; the global
  // default-vs-flag distinction is preserved by passing the original here.
  const deckPath = absolutize(
    cwd,
    initialDeckPath === absolutize(cwd, 'slides.md') && config.deck
      ? config.deck
      : initialDeckPath,
  );
  if (!existsSync(deckPath)) {
    process.stderr.write(`deckbake: deck not found at ${deckPath}\n`);
    return 2;
  }

  const logger = createLogger();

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

  const hasProvider = merged.some(
    (p) => (p.capabilities?.provides ?? []).length > 0,
  );
  const finalPlugins = hasProvider ? merged : [local(), ...merged];
  const finalConfig: DeckbakeConfig = { ...config, plugins: finalPlugins };

  const result = await runBuild(finalConfig, deckPath, {
    // Default flipped in <commit>: `deckbake build` now actually runs
    // recipes. `--dry-run` is the cheap CI-gate opt-out.
    execute: !values['dry-run'],
    keepUp: Boolean(values['keep-up']),
    failFast: Boolean(values['fail-fast']),
    logger,
  });

  if (result.issues.length > 0) return 1;
  if (result.summary.failed > 0) return 1;
  return 0;
}

async function runAddCommand(
  cwd: string,
  deckPath: string,
  positionals: readonly string[],
  values: { example?: boolean },
): Promise<number> {
  const name = positionals[1];
  if (!name) {
    process.stderr.write('deckbake add: missing plugin name\n');
    return 2;
  }
  if (!existsSync(deckPath)) {
    process.stderr.write(
      `deckbake add: no deck at ${deckPath} (run 'deckbake init' first or use --deck)\n`,
    );
    return 2;
  }
  await runAdd({
    projectDir: cwd,
    deckPath,
    name,
    withExample: values.example !== false,
  });
  return 0;
}

async function runRemoveCommand(
  cwd: string,
  deckPath: string,
  positionals: readonly string[],
): Promise<number> {
  const name = positionals[1];
  if (!name) {
    process.stderr.write('deckbake remove: missing plugin name\n');
    return 2;
  }
  if (!existsSync(deckPath)) {
    process.stderr.write(`deckbake remove: no deck at ${deckPath}\n`);
    return 2;
  }
  await runRemove({ projectDir: cwd, deckPath, name });
  return 0;
}

async function runInitCommand(
  cwd: string,
  deckPath: string,
  values: { example?: boolean },
): Promise<number> {
  await runInit({
    projectDir: cwd,
    deckPath,
    withExample: values.example !== false,
  });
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
