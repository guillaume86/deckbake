import { spawn } from 'node:child_process';
import {
  type DeckbakePlugin,
  ExecError,
  type ExecFn,
  type ExecOptions,
  type ExecResult,
} from '@deckbake/core';

export function local(): DeckbakePlugin {
  return {
    name: 'driver-local',
    capabilities: { provides: ['exec', 'interactive-shell'] },
    buildStart(ctx) {
      ctx.services.set('local:host', {
        driver: 'local',
        name: 'host',
        exec: spawnHost,
        // Empty prefix = recipe spawns the shell directly on the host.
        // This is the local-side fulfilment of the 'interactive-shell'
        // capability — driver-compose returns a docker-exec prefix; we
        // return nothing because we ARE the host.
        interactiveShellPrefix: [],
      });
    },
  };
}

export default local;

const spawnHost: ExecFn = async (cmd, opts) => {
  const result = await runSpawn(cmd, opts);
  if (result.exitCode !== 0 && !opts?.allowNonZero) {
    throw new ExecError(cmd, result);
  }
  return result;
};

function runSpawn(
  cmd: readonly string[],
  opts: ExecOptions | undefined,
): Promise<ExecResult> {
  return new Promise<ExecResult>((resolvePromise, reject) => {
    if (cmd.length === 0) {
      reject(new Error('local:host exec: cmd array is empty'));
      return;
    }
    const [bin, ...args] = cmd;
    if (!bin) {
      reject(new Error('local:host exec: cmd[0] is missing'));
      return;
    }

    const child = spawn(bin, args, {
      shell: false,
      cwd: opts?.cwd,
      env: buildEnv(opts),
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });

    child.on('error', reject);
    child.on('close', (code) => {
      resolvePromise({ stdout, stderr, exitCode: code ?? 0 });
    });

    if (opts?.stdin !== undefined) {
      const data =
        typeof opts.stdin === 'string'
          ? Buffer.from(opts.stdin, 'utf8')
          : Buffer.from(opts.stdin);
      child.stdin.end(data);
    } else {
      child.stdin.end();
    }
  });
}

function buildEnv(opts?: ExecOptions): NodeJS.ProcessEnv | undefined {
  if (!opts?.env) return undefined;
  return { ...process.env, ...opts.env };
}
