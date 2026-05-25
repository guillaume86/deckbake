// `deckbake init` — adopt deckbake into an existing Slidev project.
//
//   1. Refuse to run if the project doesn't look like a Slidev deck.
//   2. Install the deckbake metapackage (transitively brings driver-local).
//   3. Internally call `deckbake add node-script` for the recipe wiring +
//      the example slide.
//   4. Update package.json scripts (build:deck; rewrite build iff exactly
//      'slidev build').
//   5. Append public/deckbake/ to .gitignore.

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { createLogger, type Logger } from '@deckbake/core';
import { commandsFor, detectPm } from '../pm.js';
import { runAdd } from './add.js';

export interface InitOptions {
  readonly projectDir: string;
  readonly deckPath: string;
  readonly withExample: boolean;
  readonly silent?: boolean;
}

interface PkgJson {
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

async function assertSlidevProject(opts: InitOptions): Promise<void> {
  if (!existsSync(opts.deckPath)) {
    throw new Error(
      `deckbake init: this doesn't look like a Slidev project — no slides.md at ${opts.deckPath}. Run 'pnpm create deckbake' to scaffold from scratch.`,
    );
  }
  const pkgPath = join(opts.projectDir, 'package.json');
  if (!existsSync(pkgPath)) {
    throw new Error(
      `deckbake init: no package.json at ${pkgPath}. Are you in the right directory?`,
    );
  }
  const pkg = JSON.parse(await readFile(pkgPath, 'utf8')) as PkgJson;
  const hasSlidev =
    typeof pkg.dependencies?.['@slidev/cli'] === 'string' ||
    typeof pkg.devDependencies?.['@slidev/cli'] === 'string';
  if (!hasSlidev) {
    throw new Error(
      `deckbake init: @slidev/cli is not in dependencies — this doesn't look like a Slidev project. Run 'pnpm create deckbake' to scaffold from scratch.`,
    );
  }
}

function isDeckbakeResolvable(projectDir: string): boolean {
  try {
    const resolver = createRequire(join(projectDir, 'package.json'));
    resolver.resolve('deckbake/package.json');
    return true;
  } catch {
    return false;
  }
}

function installMetapackage(projectDir: string): void {
  // Skip install if deckbake is already on disk (file: dep, prior install,
  // workspace link). Lets unpublished workspaces dogfood the CLI and makes
  // re-runs of `deckbake init` idempotent.
  if (isDeckbakeResolvable(projectDir)) return;

  const pm = detectPm(projectDir);
  const { add } = commandsFor(pm);
  const [bin, ...args] = [...add, 'deckbake'];
  if (!bin) throw new Error('detectPm returned an empty install command');
  const result = spawnSync(bin, args, {
    cwd: projectDir,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.status !== 0) {
    throw new Error(
      `${bin} ${args.join(' ')} failed with exit ${result.status ?? 'null'}`,
    );
  }
}

async function updatePackageScripts(
  projectDir: string,
  logger: Logger,
): Promise<void> {
  const pkgPath = join(projectDir, 'package.json');
  const pkg = JSON.parse(await readFile(pkgPath, 'utf8')) as PkgJson;
  pkg.scripts ??= {};

  if (!pkg.scripts['build:deck']) {
    pkg.scripts['build:deck'] = 'deckbake build';
    logger.success("added 'build:deck' script to package.json");
  }
  // Companion to `build:deck` — same command, --dry-run flag. Cheap
  // (no Docker, no IO) so it makes a good PR-time CI gate; the full
  // bake stays on `build:deck`.
  if (!pkg.scripts['check:deck']) {
    pkg.scripts['check:deck'] = 'deckbake build --dry-run';
    logger.success("added 'check:deck' script to package.json");
  }

  const existingBuild = pkg.scripts['build'];
  if (existingBuild === undefined) {
    pkg.scripts['build'] = 'deckbake build && slidev build';
    logger.success("added 'build' script to package.json");
  } else if (existingBuild === 'slidev build') {
    pkg.scripts['build'] = 'deckbake build && slidev build';
    logger.success("rewrote 'build' script to bake artefacts before exporting");
  } else {
    logger.notice(
      `existing 'build' script (${existingBuild}) left untouched — prepend 'deckbake build && ' yourself if you want pre-bake`,
    );
  }

  await writeFile(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
}

async function ensureGitignoreEntry(projectDir: string): Promise<boolean> {
  const path = join(projectDir, '.gitignore');
  const entry = 'public/deckbake/';
  const text = existsSync(path) ? await readFile(path, 'utf8') : '';
  if (text.split(/\r?\n/).some((line) => line.trim() === entry)) {
    return false;
  }
  const sep = text === '' || text.endsWith('\n') ? '' : '\n';
  await appendFile(path, `${sep}${entry}\n`, 'utf8');
  return true;
}

export async function runInit(opts: InitOptions): Promise<void> {
  const logger = createLogger({ silent: opts.silent });

  await assertSlidevProject(opts);

  logger.section('Initialising deckbake');
  if (isDeckbakeResolvable(opts.projectDir)) {
    logger.success('deckbake already installed; skipping install');
  } else {
    logger.info('  installing deckbake...');
    installMetapackage(opts.projectDir);
    logger.success('installed deckbake');
  }

  // Wire up the default recipe + example slide.
  await runAdd({
    projectDir: opts.projectDir,
    deckPath: opts.deckPath,
    name: '@deckbake/recipe-node-script',
    withExample: opts.withExample,
    ...(opts.silent !== undefined ? { silent: opts.silent } : {}),
  });

  logger.section('Wiring init defaults');
  await updatePackageScripts(opts.projectDir, logger);
  const gitignoreChanged = await ensureGitignoreEntry(opts.projectDir);
  if (gitignoreChanged)
    logger.success("added 'public/deckbake/' to .gitignore");

  logger.info('\nDone. next: pnpm build:deck && pnpm dev');
}
