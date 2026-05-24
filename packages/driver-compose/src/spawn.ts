import { spawn } from 'node:child_process';
import type { ExecOptions, ExecResult } from '@deckbake/core';

// Local copy of driver-local's runSpawn. Kept here intentionally — when a
// third driver wants the same helper, extract to a shared utility. Until
// then, the duplication is cheaper than the abstraction (Hyrum's Law).
export function runSpawn(
  cmd: readonly string[],
  opts?: Pick<ExecOptions, 'cwd' | 'env' | 'stdin' | 'onStdout'> & {
    readonly onStderr?: (line: string) => void;
  },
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
    const outBuffer = lineBuffer(opts?.onStdout);
    const errBuffer = lineBuffer(opts?.onStderr);
    child.stdout.on('data', (chunk: Buffer) => {
      const s = chunk.toString('utf8');
      stdout += s;
      outBuffer.push(s);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      const s = chunk.toString('utf8');
      stderr += s;
      errBuffer.push(s);
    });

    child.on('error', reject);
    child.on('close', (code) => {
      outBuffer.flush();
      errBuffer.flush();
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

// Line-buffers an incoming stream and fires `onLine(line)` per
// complete line (with trailing \r and \n stripped). On flush, the
// remaining tail (no trailing newline) is emitted as one final line if
// non-empty.
function lineBuffer(onLine: ((line: string) => void) | undefined): {
  push: (chunk: string) => void;
  flush: () => void;
} {
  if (!onLine) {
    return { push: () => {}, flush: () => {} };
  }
  let tail = '';
  return {
    push(chunk) {
      tail += chunk;
      let idx = tail.indexOf('\n');
      while (idx !== -1) {
        const line = tail.slice(0, idx).replace(/\r$/, '');
        if (line) onLine(line);
        tail = tail.slice(idx + 1);
        idx = tail.indexOf('\n');
      }
    },
    flush() {
      const remainder = tail.replace(/\r$/, '');
      if (remainder) onLine(remainder);
      tail = '';
    },
  };
}

function buildEnv(
  opts?: Pick<ExecOptions, 'env'>,
): NodeJS.ProcessEnv | undefined {
  if (!opts?.env) return undefined;
  return { ...process.env, ...opts.env };
}
