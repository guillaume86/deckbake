import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type DeckbakePlugin,
  ExecError,
  type ExecFn,
  type ExecOptions,
  type ExecResult,
  type InteractiveShellOptions,
  type InteractiveShellSpec,
  type WriteTextOptions,
  type WrittenText,
} from '@deckbake/core';

export function local(): DeckbakePlugin {
  // No buildEnd: the local driver holds no shared infrastructure across
  // recipes. Per-recipe temp files are cleaned by writeText().cleanup(),
  // so there is nothing to tear down (unlike driver-compose's stack).
  return {
    name: 'driver-local',
    capabilities: { provides: ['exec', 'interactive-shell'] },
    buildStart(ctx) {
      ctx.services.set('local:host', {
        driver: 'local',
        name: 'host',
        exec: spawnHost,
        // No docker boundary to cross — the recipe's args ARE the argv,
        // and env propagates straight to the host-spawned PTY. The
        // compose-side equivalent bakes `-e K=V` into `cmd` instead.
        interactiveShell(opts: InteractiveShellOptions): InteractiveShellSpec {
          return opts.env !== undefined
            ? { cmd: opts.args, env: opts.env }
            : { cmd: opts.args };
        },
        writeText(
          content: string,
          opts?: WriteTextOptions,
        ): Promise<WrittenText> {
          return writeTextLocal(content, opts);
        },
      });
    },
  };
}

async function writeTextLocal(
  content: string,
  opts?: WriteTextOptions,
): Promise<WrittenText> {
  const suffix = opts?.suffix ?? '';
  const path = join(
    tmpdir(),
    `deckbake-${randomBytes(8).toString('hex')}${suffix}`,
  );
  await writeFile(path, content, 'utf8');
  return {
    path,
    cleanup: async () => {
      await rm(path, { force: true }).catch(() => undefined);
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
    const outBuffer = lineBuffer(opts?.onStdout);
    child.stdout.on('data', (chunk: Buffer) => {
      const s = chunk.toString('utf8');
      stdout += s;
      outBuffer.push(s);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });

    child.on('error', reject);
    child.on('close', (code) => {
      outBuffer.flush();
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

// Line-buffers an incoming stream and fires `onLine(line)` per complete
// line (with trailing \r and \n stripped). On flush, the remaining tail
// (no trailing newline) is emitted as one final line if non-empty. Mirrors
// driver-compose's copy — kept local until a third driver wants it.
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
