// `deckbake remove <name>` — reverse of `deckbake add`.

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { createLogger } from '@deckbake/core';
import { removeAddon } from '../headmatter.js';
import { commandsFor, detectPm } from '../pm.js';

export interface RemoveOptions {
  readonly projectDir: string;
  readonly deckPath: string;
  readonly name: string;
  readonly silent?: boolean;
}

const SHORT_PREFIXES = ['@deckbake/recipe-', '@deckbake/driver-'] as const;

function candidates(name: string): string[] {
  if (name.startsWith('@')) return [name];
  return SHORT_PREFIXES.map((p) => `${p}${name}`);
}

async function findInstalled(
  projectDir: string,
  options: string[],
): Promise<string | null> {
  const resolver = createRequire(join(projectDir, 'package.json'));
  for (const candidate of options) {
    try {
      resolver.resolve(`${candidate}/package.json`);
      return candidate;
    } catch {
      // not installed
    }
  }
  return null;
}

function uninstallPackage(projectDir: string, pkgName: string): void {
  const pm = detectPm(projectDir);
  const { remove } = commandsFor(pm);
  const [bin, ...args] = [...remove, pkgName];
  if (!bin) throw new Error('detectPm returned an empty remove command');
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

async function stripConfigBlock(
  projectDir: string,
  pkgName: string,
): Promise<void> {
  const configPath = join(projectDir, 'deckbake.config.ts');
  if (!existsSync(configPath)) return;
  const text = await readFile(configPath, 'utf8');
  // Strip the commented-out block we wrote in `add`. Tolerant: matches the
  // `// <pkg> — ...` header line and the `// <hint>,` line that follows.
  const lines = text.split('\n');
  const out: string[] = [];
  let skipNext = false;
  for (const line of lines) {
    if (skipNext) {
      skipNext = false;
      continue;
    }
    if (line.includes(`// ${pkgName} — uncomment and configure:`)) {
      // `add` prefixes the block with a blank line; drop it too so repeated
      // add/remove cycles don't accumulate orphaned blank lines.
      if (out.length > 0 && out[out.length - 1] === '') out.pop();
      skipNext = true;
      continue;
    }
    out.push(line);
  }
  await writeFile(configPath, out.join('\n'), 'utf8');
}

export async function runRemove(opts: RemoveOptions): Promise<void> {
  const logger = createLogger({ silent: opts.silent });
  const options = candidates(opts.name);
  const pkgName = await findInstalled(opts.projectDir, options);
  if (!pkgName) {
    throw new Error(
      `deckbake remove: '${opts.name}' is not installed (tried ${options.join(', ')})`,
    );
  }

  logger.section(`Removing ${pkgName}`);
  logger.info(`  uninstalling ${pkgName}...`);
  uninstallPackage(opts.projectDir, pkgName);
  logger.success(`uninstalled ${pkgName}`);

  const removed = await removeAddon(opts.deckPath, pkgName);
  if (removed.changed)
    logger.success(`removed ${pkgName} from slides.md addons:`);

  await stripConfigBlock(opts.projectDir, pkgName);
  logger.success(`stripped any commented config block for ${pkgName}`);
}
