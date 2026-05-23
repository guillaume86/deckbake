import { spawn } from 'node:child_process';
import type { ExecOptions, ExecResult } from '@deckbake/core';

// Local copy of driver-local's runSpawn. Kept here intentionally — when a
// third driver wants the same helper, extract to a shared utility. Until
// then, the duplication is cheaper than the abstraction (Hyrum's Law).
export function runSpawn(
  cmd: readonly string[],
  opts?: Pick<ExecOptions, 'cwd' | 'env' | 'stdin'>,
): Promise<ExecResult> {
  return new Promise<ExecResult>((resolvePromise, reject) => {
    if (cmd.length === 0) {
      reject(new Error('driver-compose spawn: cmd array is empty'));
      return;
    }
    const [bin, ...args] = cmd;
    if (!bin) {
      reject(new Error('driver-compose spawn: cmd[0] is missing'));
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

function buildEnv(
  opts?: Pick<ExecOptions, 'env'>,
): NodeJS.ProcessEnv | undefined {
  if (!opts?.env) return undefined;
  return { ...process.env, ...opts.env };
}
