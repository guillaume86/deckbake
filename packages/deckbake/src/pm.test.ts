import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { commandsFor, detectPm } from './pm.js';

let workDir = '';

beforeEach(async () => {
  workDir = await mkdtemp(join(tmpdir(), 'deckbake-pm-'));
  delete process.env['npm_config_user_agent'];
});

afterEach(async () => {
  await rm(workDir, { recursive: true, force: true });
});

describe('detectPm', () => {
  it('detects pnpm from user-agent', () => {
    process.env['npm_config_user_agent'] = 'pnpm/11.1.3 npm/? node/v22.0.0';
    expect(detectPm(workDir)).toBe('pnpm');
  });

  it('detects yarn from user-agent', () => {
    process.env['npm_config_user_agent'] = 'yarn/4.0.0 npm/? node/v22.0.0';
    expect(detectPm(workDir)).toBe('yarn');
  });

  it('detects npm from user-agent', () => {
    process.env['npm_config_user_agent'] = 'npm/10.0.0 node/v20.0.0';
    expect(detectPm(workDir)).toBe('npm');
  });

  it('detects bun from user-agent', () => {
    process.env['npm_config_user_agent'] = 'bun/1.0.0';
    expect(detectPm(workDir)).toBe('bun');
  });

  it('falls back to pnpm-lock.yaml', async () => {
    await writeFile(join(workDir, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n');
    expect(detectPm(workDir)).toBe('pnpm');
  });

  it('falls back to yarn.lock', async () => {
    await writeFile(join(workDir, 'yarn.lock'), '');
    expect(detectPm(workDir)).toBe('yarn');
  });

  it('falls back to package-lock.json', async () => {
    await writeFile(join(workDir, 'package-lock.json'), '{}');
    expect(detectPm(workDir)).toBe('npm');
  });

  it('defaults to npm when no signal', () => {
    expect(detectPm(workDir)).toBe('npm');
  });
});

describe('commandsFor', () => {
  it('returns pnpm commands', () => {
    expect(commandsFor('pnpm')).toEqual({
      add: ['pnpm', 'add'],
      remove: ['pnpm', 'remove'],
    });
  });
  it('returns npm commands', () => {
    expect(commandsFor('npm')).toEqual({
      add: ['npm', 'install'],
      remove: ['npm', 'uninstall'],
    });
  });
  it('returns yarn commands', () => {
    expect(commandsFor('yarn')).toEqual({
      add: ['yarn', 'add'],
      remove: ['yarn', 'remove'],
    });
  });
  it('returns bun commands', () => {
    expect(commandsFor('bun')).toEqual({
      add: ['bun', 'add'],
      remove: ['bun', 'remove'],
    });
  });
});
