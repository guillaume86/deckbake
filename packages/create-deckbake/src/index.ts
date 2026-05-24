// Programmatic entry point. The CLI lives in cli.ts; this file exposes a
// function for tooling that wants to scaffold without spawning a binary.

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

export type PackageManager = 'pnpm' | 'npm' | 'yarn' | 'bun';

export interface ScaffoldOptions {
  readonly dir: string;
  readonly cwd?: string;
  readonly pm?: PackageManager;
}

function detectPm(): PackageManager {
  const ua = process.env['npm_config_user_agent'] ?? '';
  const head = ua.split(' ')[0] ?? '';
  const name = head.split('/')[0];
  if (name === 'pnpm' || name === 'yarn' || name === 'bun') return name;
  if (name === 'npm') return 'npm';
  return 'npm';
}

function createSlidevCommand(
  pm: PackageManager,
  dir: string,
): readonly string[] {
  switch (pm) {
    case 'pnpm':
      return ['pnpm', 'create', 'slidev@latest', dir];
    case 'yarn':
      return ['yarn', 'create', 'slidev', dir];
    case 'bun':
      return ['bun', 'create', 'slidev', dir];
    case 'npm':
      return ['npm', 'create', 'slidev@latest', '--', dir];
  }
}

function dlxCommand(pm: PackageManager, args: readonly string[]): string[] {
  // Run a freshly-downloaded `deckbake init` against the just-scaffolded
  // project. Mirrors how `pnpm dlx deckbake init` works for existing
  // Slidev projects.
  switch (pm) {
    case 'pnpm':
      return ['pnpm', 'dlx', ...args];
    case 'yarn':
      return ['yarn', 'dlx', ...args];
    case 'bun':
      return ['bunx', ...args];
    case 'npm':
      return ['npx', '-y', ...args];
  }
}

export async function scaffold(opts: ScaffoldOptions): Promise<void> {
  const pm = opts.pm ?? detectPm();
  const cwd = opts.cwd ?? process.cwd();
  const targetDir = resolve(cwd, opts.dir);

  const slidev = createSlidevCommand(pm, opts.dir);
  const [bin, ...args] = slidev;
  if (!bin) throw new Error('create-slidev command resolution returned empty');

  const slidevResult = spawnSync(bin, args, {
    cwd,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (slidevResult.status !== 0) {
    throw new Error(
      `${bin} ${args.join(' ')} failed with exit ${slidevResult.status ?? 'null'}`,
    );
  }

  if (!existsSync(targetDir)) {
    throw new Error(
      `create-deckbake: '${opts.dir}' was not created by ${bin} — aborting before deckbake init`,
    );
  }

  // Run `deckbake init` inside the new project.
  const init = dlxCommand(pm, ['deckbake', 'init']);
  const [initBin, ...initArgs] = init;
  if (!initBin)
    throw new Error('deckbake init command resolution returned empty');
  const initResult = spawnSync(initBin, initArgs, {
    cwd: targetDir,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, npm_config_user_agent: `${pm}/0` },
  });
  if (initResult.status !== 0) {
    throw new Error(
      `${initBin} ${initArgs.join(' ')} failed with exit ${initResult.status ?? 'null'}`,
    );
  }
}
