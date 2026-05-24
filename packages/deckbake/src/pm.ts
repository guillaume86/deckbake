// Detect the consumer's package manager.
//
// Strategy:
//   1. npm_config_user_agent (set by every modern pm when it spawns scripts /
//      dlx / npx). Prefix tells us pnpm vs npm vs yarn vs bun.
//   2. Fall back to lockfile detection in the project dir (pnpm-lock.yaml,
//      package-lock.json, yarn.lock, bun.lockb).
//   3. Final fallback: npm.

export type PackageManager = 'pnpm' | 'npm' | 'yarn' | 'bun';

import { existsSync } from 'node:fs';
import { join } from 'node:path';

export function detectPm(projectDir: string): PackageManager {
  const ua = process.env['npm_config_user_agent'];
  if (typeof ua === 'string' && ua.length > 0) {
    const head = ua.split(' ')[0] ?? '';
    const name = head.split('/')[0];
    if (name === 'pnpm' || name === 'yarn' || name === 'bun') return name;
    if (name === 'npm') return 'npm';
  }
  if (existsSync(join(projectDir, 'pnpm-lock.yaml'))) return 'pnpm';
  if (existsSync(join(projectDir, 'yarn.lock'))) return 'yarn';
  if (existsSync(join(projectDir, 'bun.lockb'))) return 'bun';
  if (existsSync(join(projectDir, 'package-lock.json'))) return 'npm';
  return 'npm';
}

export interface PmCommands {
  readonly add: readonly string[];
  readonly remove: readonly string[];
}

export function commandsFor(pm: PackageManager): PmCommands {
  switch (pm) {
    case 'pnpm':
      return { add: ['pnpm', 'add'], remove: ['pnpm', 'remove'] };
    case 'yarn':
      return { add: ['yarn', 'add'], remove: ['yarn', 'remove'] };
    case 'bun':
      return { add: ['bun', 'add'], remove: ['bun', 'remove'] };
    case 'npm':
      return { add: ['npm', 'install'], remove: ['npm', 'uninstall'] };
  }
}
