import type { IPty } from 'node-pty';

export interface PtySpawnOptions {
  readonly cmd: readonly string[];
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly cols?: number;
  readonly rows?: number;
}

export interface PtyHandle {
  write(data: string): void;
  onData(cb: (data: string) => void): { dispose(): void };
  onExit(cb: (info: { exitCode: number; signal?: number }) => void): {
    dispose(): void;
  };
  resize(cols: number, rows: number): void;
  kill(signal?: string): void;
}

// node-pty is a native module — keep its import lazy so the cast-recorder
// package loads in environments where the binary isn't built (e.g. consumers
// that only import the DSL parser for tooling). The first spawnPty() call
// triggers the dynamic import.
let nodePtyPromise: Promise<typeof import('node-pty')> | undefined;
async function loadNodePty(): Promise<typeof import('node-pty')> {
  if (!nodePtyPromise) {
    nodePtyPromise = import('node-pty');
  }
  return nodePtyPromise;
}

export async function spawnPty(opts: PtySpawnOptions): Promise<PtyHandle> {
  if (opts.cmd.length === 0) {
    throw new Error('spawnPty: cmd is empty');
  }
  const [bin, ...args] = opts.cmd as [string, ...string[]];
  const nodePty = await loadNodePty();
  const proc: IPty = nodePty.spawn(bin, args, {
    cols: opts.cols ?? 100,
    rows: opts.rows ?? 30,
    cwd: opts.cwd ?? process.cwd(),
    env: opts.env ? { ...process.env, ...opts.env } : process.env,
  });
  return {
    write(data) {
      proc.write(data);
    },
    onData(cb) {
      return proc.onData(cb);
    },
    onExit(cb) {
      return proc.onExit((info) => {
        const exitCode = info.exitCode ?? 0;
        const signal = info.signal;
        cb(signal === undefined ? { exitCode } : { exitCode, signal });
      });
    },
    resize(cols, rows) {
      proc.resize(cols, rows);
    },
    kill(signal) {
      proc.kill(signal);
    },
  };
}
