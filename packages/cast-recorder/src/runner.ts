import { readFile } from 'node:fs/promises';
import { AsciicastWriter } from './asciicast.js';
import { type Instruction, parseTape } from './dsl.js';
import { type PtyHandle, type PtySpawnOptions, spawnPty } from './pty.js';

const ARROW_KEYS: Record<'up' | 'down' | 'left' | 'right', string> = {
  up: '\x1b[A',
  down: '\x1b[B',
  right: '\x1b[C',
  left: '\x1b[D',
};

export interface RunTapeOptions {
  readonly tapePath: string;
  readonly castPath: string;
  readonly shellCmd: readonly string[];
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly cols?: number;
  readonly rows?: number;
  readonly defaultWaitMs?: number;
  readonly defaultDelayMs?: number;
  readonly expectTimeoutMs?: number;
  // Budget for the shell to exit after EOT is sent (separate from
  // expectTimeoutMs, which is the mid-tape per-`expect` budget). A
  // well-behaved bash exits in <100ms; if the shell doesn't exit within
  // this window we kill it. Defaults to 3000.
  //
  // Why this exists: on Windows + conpty, node-pty's `onExit` can fail
  // to fire after the underlying process is gone (the conpty agent
  // crashes with `AttachConsole failed` against `docker.exe`). Without a
  // cap here, the post-EOT race waits the full `expectTimeoutMs` —
  // which is sized for slow mid-tape `expect` waits (minutes) and turns
  // the silent post-EOT phase into a multi-minute hang.
  readonly gracefulExitMs?: number;
  readonly title?: string;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly ptyFactory?: (opts: PtySpawnOptions) => Promise<PtyHandle>;
  // Fires before each instruction runs. Recipe-asciinema uses this to
  // surface typed commands as sub-progress on the parent task row
  // (`ctx.task?.detail('› git switch master')`). Fires for every
  // instruction; consumers filter (e.g. only render `send` / `sendLine`).
  readonly onInstruction?: (instr: Instruction) => void;
}

export interface RecordResult {
  readonly castPath: string;
  readonly bytes: number;
  readonly durationMs: number;
  readonly exitCode: number;
  readonly markerCount: number;
}

export async function runTape(opts: RunTapeOptions): Promise<RecordResult> {
  const tapeContent = await readFile(opts.tapePath, 'utf8');
  const instructions = parseTape(tapeContent);
  return runInstructions(instructions, opts);
}

export async function runInstructions(
  instructions: readonly Instruction[],
  opts: RunTapeOptions,
): Promise<RecordResult> {
  const now = opts.now ?? Date.now;
  const sleepFn = opts.sleep ?? defaultSleep;
  const factory = opts.ptyFactory ?? spawnPty;
  const cols = opts.cols ?? 100;
  const rows = opts.rows ?? 30;
  const expectTimeoutMs = opts.expectTimeoutMs ?? 30_000;
  const gracefulExitMs = opts.gracefulExitMs ?? 3_000;

  const startedAt = now();
  const writer = await AsciicastWriter.open(opts.castPath, {
    width: cols,
    height: rows,
    timestamp: Math.floor(startedAt / 1000),
    ...(opts.title !== undefined ? { title: opts.title } : {}),
  });

  const pty = await factory({
    cmd: opts.shellCmd,
    ...(opts.cwd !== undefined ? { cwd: opts.cwd } : {}),
    ...(opts.env !== undefined ? { env: opts.env } : {}),
    cols,
    rows,
  });

  const state: RunState = {
    waitMs: opts.defaultWaitMs ?? 80,
    delayMs: opts.defaultDelayMs ?? 150,
    expectTimeoutMs,
    buffer: '',
    pending: [],
  };

  const dataSub = pty.onData((data) => {
    state.buffer += data;
    writer.writeOutput(data, now());
    drainPending(state);
  });
  let exitInfo: { exitCode: number; signal?: number } | undefined;
  const exitPromise = new Promise<void>((resolve) => {
    const sub = pty.onExit((info) => {
      exitInfo = info;
      // Shell is gone — no more output is coming. Reject any pending
      // matchers so the recipe fails fast instead of stalling up to
      // expectTimeoutMs (often minutes). Tape authors get a clear
      // "shell exited (code N) before /pattern/ matched" instead of
      // a generic timeout that masks the real failure.
      const pending = state.pending.splice(0);
      for (const p of pending) {
        clearTimeout(p.timer);
        p.reject(
          new Error(
            `cast-recorder: shell exited (code ${info.exitCode}) before ${p.description} matched`,
          ),
        );
      }
      sub.dispose();
      resolve();
    });
  });

  let markerCount = 0;
  try {
    for (const instr of instructions) {
      await sleepFn(state.waitMs);
      opts.onInstruction?.(instr);
      if (instr.kind === 'marker') {
        writer.writeMarker(instr.label, now());
        markerCount++;
        continue;
      }
      await runInstruction(instr, pty, state, sleepFn);
    }
    await sleepFn(state.waitMs);
    pty.write('\x04'); // EOT — graceful shell exit.
    // Bash exits in <100ms after EOT. Anything past gracefulExitMs is a
    // wedged shell — kill it rather than waiting expectTimeoutMs (which
    // is sized for slow `expect` waits mid-tape, not for shell exit).
    await Promise.race([
      exitPromise,
      sleepFn(gracefulExitMs).then(() => pty.kill()),
    ]);
  } finally {
    dataSub.dispose();
    await writer.close();
  }

  return {
    castPath: opts.castPath,
    bytes: writer.bytes,
    durationMs: now() - startedAt,
    exitCode: exitInfo?.exitCode ?? 0,
    markerCount,
  };
}

interface PendingMatch {
  readonly matcher: (
    buffer: string,
  ) => { index: number; length: number } | null;
  readonly description: string;
  readonly resolve: () => void;
  readonly reject: (err: Error) => void;
  readonly timer: NodeJS.Timeout;
}

interface RunState {
  waitMs: number;
  delayMs: number;
  expectTimeoutMs: number;
  buffer: string;
  pending: PendingMatch[];
}

function drainPending(state: RunState): void {
  while (state.pending.length > 0) {
    const head = state.pending[0];
    if (!head) return;
    const m = head.matcher(state.buffer);
    if (!m) return;
    state.buffer = state.buffer.slice(m.index + m.length);
    clearTimeout(head.timer);
    state.pending.shift();
    head.resolve();
  }
}

function awaitMatch(
  state: RunState,
  matcher: (buffer: string) => { index: number; length: number } | null,
  description: string,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      const idx = state.pending.findIndex((p) => p.timer === timer);
      if (idx >= 0) state.pending.splice(idx, 1);
      reject(
        new Error(
          `cast-recorder: timed out after ${state.expectTimeoutMs}ms waiting for ${description}`,
        ),
      );
    }, state.expectTimeoutMs);
    state.pending.push({ matcher, description, resolve, reject, timer });
    drainPending(state);
  });
}

function expectRegex(state: RunState, pattern: string): Promise<void> {
  let regex: RegExp;
  try {
    regex = new RegExp(pattern);
  } catch (err) {
    return Promise.reject(
      new Error(
        `expect: invalid regex /${pattern}/: ${(err as Error).message}`,
      ),
    );
  }
  return awaitMatch(
    state,
    (buf) => {
      const m = regex.exec(buf);
      if (!m) return null;
      return { index: m.index, length: m[0].length };
    },
    `/${pattern}/`,
  );
}

function expectLiteral(state: RunState, literal: string): Promise<void> {
  return awaitMatch(
    state,
    (buf) => {
      const idx = buf.indexOf(literal);
      if (idx < 0) return null;
      return { index: idx, length: literal.length };
    },
    `literal ${JSON.stringify(literal)}`,
  );
}

async function runInstruction(
  instr: Instruction,
  pty: PtyHandle,
  state: RunState,
  sleep: (ms: number) => Promise<void>,
): Promise<void> {
  switch (instr.kind) {
    case 'wait':
      state.waitMs = instr.ms;
      return;
    case 'delay':
      state.delayMs = instr.ms;
      return;
    case 'expect':
      await expectRegex(state, instr.pattern);
      return;
    case 'sendCharacter':
      pty.write(instr.text);
      return;
    case 'sendControl':
      pty.write(controlChar(instr.char));
      return;
    case 'sendArrow': {
      const seq = ARROW_KEYS[instr.direction];
      for (let i = 0; i < instr.count; i++) {
        await sleep(state.delayMs);
        pty.write(seq);
      }
      if (instr.enter) pty.write('\n');
      return;
    }
    case 'send':
      await typeWithEcho(instr.text, pty, state, sleep);
      await sleep(state.delayMs);
      return;
    case 'sendLine':
      await typeWithEcho(instr.text, pty, state, sleep);
      await sleep(state.delayMs);
      pty.write('\n');
      return;
    case 'marker':
      // Handled by the writer side in runInstructions — runInstruction is
      // pty-only. We return here so the switch is exhaustive; the actual
      // writeMarker call happens before instruction dispatch.
      return;
  }
}

// Mirrors asciinema-automation's per-char "send + expect echo" pattern:
// the shell echoes each typed char back through the pty, and we advance
// past the echo so subsequent `expect` directives only see post-echo output.
async function typeWithEcho(
  text: string,
  pty: PtyHandle,
  state: RunState,
  sleep: (ms: number) => Promise<void>,
): Promise<void> {
  for (const ch of text) {
    await sleep(state.delayMs);
    pty.write(ch);
    await expectLiteral(state, ch);
  }
}

function controlChar(c: string): string {
  if (c.length !== 1) {
    throw new Error(`sendcontrol: expected single character, got ${c}`);
  }
  const code = c.charCodeAt(0);
  if (code >= 0x61 && code <= 0x7a) {
    return String.fromCharCode(code - 0x60);
  }
  if (code >= 0x40 && code <= 0x5f) {
    return String.fromCharCode(code - 0x40);
  }
  throw new Error(`sendcontrol: unsupported control char '${c}'`);
}

function defaultSleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}
