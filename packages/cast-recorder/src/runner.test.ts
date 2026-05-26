import { readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Instruction } from './dsl.js';
import type { PtyHandle, PtySpawnOptions } from './pty.js';
import { runInstructions } from './runner.js';

interface FakePty extends PtyHandle {
  readonly writes: string[];
  emit(data: string): void;
  exit(code: number): void;
}

function makeFakePty(): FakePty {
  const writes: string[] = [];
  const dataListeners = new Set<(d: string) => void>();
  const exitListeners = new Set<(info: { exitCode: number }) => void>();
  return {
    writes,
    write(data) {
      writes.push(data);
      // Echo printable chars back so the runner's typeWithEcho can advance.
      for (const ch of data) {
        if (ch >= ' ' && ch <= '~') {
          setImmediate(() => {
            for (const cb of dataListeners) cb(ch);
          });
        }
      }
    },
    onData(cb) {
      dataListeners.add(cb);
      return { dispose: () => dataListeners.delete(cb) };
    },
    onExit(cb) {
      exitListeners.add(cb);
      return { dispose: () => exitListeners.delete(cb) };
    },
    resize() {},
    kill() {
      for (const cb of exitListeners) cb({ exitCode: 0 });
    },
    emit(data) {
      for (const cb of dataListeners) cb(data);
    },
    exit(code) {
      for (const cb of exitListeners) cb({ exitCode: code });
    },
  };
}

function firstLineJson(text: string): Record<string, unknown> {
  const first = text.trim().split('\n')[0] ?? '';
  return JSON.parse(first);
}

describe('runInstructions', () => {
  it('runs sendLine then expect, advancing past echo + match', async () => {
    const path = join(tmpdir(), `deckbake-runner-${Date.now()}.cast`);
    const fake = makeFakePty();

    const instructions: Instruction[] = [
      { kind: 'sendLine', text: 'echo hi' },
      { kind: 'expect', pattern: 'hi' },
    ];

    // After the echo of 'echo hi' is consumed by typeWithEcho, we simulate
    // bash's response containing 'hi' so the expect resolves.
    setTimeout(() => fake.emit('\r\nhi\r\n>>> '), 50);
    setTimeout(() => fake.exit(0), 200);

    const result = await runInstructions(instructions, {
      tapePath: '',
      castPath: path,
      shellCmd: ['fake'],
      defaultWaitMs: 0,
      defaultDelayMs: 0,
      expectTimeoutMs: 2000,
      ptyFactory: async (_opts: PtySpawnOptions) => fake,
    });

    expect(result.exitCode).toBe(0);
    expect(result.bytes).toBeGreaterThan(0);
    const cast = await readFile(path, 'utf8');
    const header = firstLineJson(cast);
    expect(header['version']).toBe(2);
    expect(fake.writes).toContain('\n');
    await rm(path, { force: true });
  });

  it('expect throws on timeout', async () => {
    const path = join(tmpdir(), `deckbake-runner-timeout-${Date.now()}.cast`);
    const fake = makeFakePty();
    setTimeout(() => fake.exit(0), 500);
    await expect(
      runInstructions([{ kind: 'expect', pattern: 'never-arrives' }], {
        tapePath: '',
        castPath: path,
        shellCmd: ['fake'],
        defaultWaitMs: 0,
        defaultDelayMs: 0,
        expectTimeoutMs: 50,
        ptyFactory: async () => fake,
      }),
    ).rejects.toThrow(/timed out/);
    await rm(path, { force: true });
  });

  it('expect throws fast when pty exits before match (not after expectTimeoutMs)', async () => {
    const path = join(tmpdir(), `deckbake-runner-ptyexit-${Date.now()}.cast`);
    const fake = makeFakePty();
    // Pty exits non-zero before any matching output arrives. The runner
    // should reject the pending expect immediately rather than waiting
    // the full expectTimeoutMs (which would mask the real failure).
    setTimeout(() => fake.exit(1), 30);
    await expect(
      runInstructions([{ kind: 'expect', pattern: 'never-arrives' }], {
        tapePath: '',
        castPath: path,
        shellCmd: ['fake'],
        defaultWaitMs: 0,
        defaultDelayMs: 0,
        expectTimeoutMs: 60_000,
        ptyFactory: async () => fake,
      }),
    ).rejects.toThrow(/shell exited \(code 1\)/);
    await rm(path, { force: true });
  });

  it('kills the shell after gracefulExitMs when onExit never fires (separate from expectTimeoutMs)', async () => {
    const path = join(tmpdir(), `deckbake-runner-graceful-${Date.now()}.cast`);
    const fake = makeFakePty();
    let killed = false;
    // Override kill so it does NOT synthesize an onExit. This mirrors
    // the Windows/conpty failure mode where pty.onExit never fires
    // after the underlying process is gone.
    fake.kill = () => {
      killed = true;
    };
    // Track sleeps so we can prove the post-EOT race used gracefulExitMs,
    // not expectTimeoutMs.
    const slept: number[] = [];
    const sleep = (ms: number) => {
      slept.push(ms);
      return Promise.resolve();
    };

    const result = await runInstructions([], {
      tapePath: '',
      castPath: path,
      shellCmd: ['fake'],
      defaultWaitMs: 0,
      defaultDelayMs: 0,
      expectTimeoutMs: 600_000,
      gracefulExitMs: 50,
      sleep,
      ptyFactory: async () => fake,
    });

    expect(killed).toBe(true);
    expect(result.exitCode).toBe(0);
    // The post-EOT race must sleep gracefulExitMs (50), never the full
    // expectTimeoutMs (600_000). Conflating them was the 10-minute hang.
    expect(slept).toContain(50);
    expect(slept).not.toContain(600_000);
    await rm(path, { force: true });
  });

  it('wait/delay directives mutate per-instruction timing', async () => {
    const path = join(tmpdir(), `deckbake-runner-wait-${Date.now()}.cast`);
    const fake = makeFakePty();
    const slept: number[] = [];
    const sleep = (ms: number) => {
      slept.push(ms);
      return Promise.resolve();
    };
    setTimeout(() => fake.exit(0), 100);
    await runInstructions(
      [
        { kind: 'wait', ms: 200 },
        { kind: 'delay', ms: 25 },
        { kind: 'sendLine', text: 'x' },
      ],
      {
        tapePath: '',
        castPath: path,
        shellCmd: ['fake'],
        defaultWaitMs: 10,
        defaultDelayMs: 5,
        expectTimeoutMs: 1000,
        sleep,
        ptyFactory: async () => fake,
      },
    );
    expect(slept[0]).toBe(10);
    expect(slept[1]).toBe(200);
    expect(slept[2]).toBe(200);
    expect(slept).toContain(25);
    await rm(path, { force: true });
  });
});
