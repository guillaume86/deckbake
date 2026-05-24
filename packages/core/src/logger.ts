import type { Logger, TaskHandle, TaskOptions } from './types.js';

// TTY-aware logger backing the CLI and the build pipeline. Renders
// section dividers, in-place Braille spinners with elapsed-time
// counters, and coloured success/failure glyphs when stdout is a TTY;
// falls back to plain line-per-event output otherwise (CI, redirected
// stdout). `silent: true` suppresses everything.

const PREFIX = '[deckbake]';

const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
const SPINNER_INTERVAL_MS = 80;

const ESC = '\x1b[';
const RESET = `${ESC}0m`;
const C_RED = `${ESC}31m`;
const C_GREEN = `${ESC}32m`;
const C_YELLOW = `${ESC}33m`;
const C_BLUE = `${ESC}34m`;
const C_DIM = `${ESC}2m`;
const CLEAR_LINE = `${ESC}2K\r`;

// Structural stream type — accepts both `process.stdout` (a
// `WriteStream` with `isTTY` + terminal methods) and a plain `Writable`
// in tests. We only need write + optional isTTY.
export type LogStream = NodeJS.WritableStream & { readonly isTTY?: boolean };

export interface CreateLoggerOptions {
  // `exactOptionalPropertyTypes` is on workspace-wide, so each optional
  // explicitly accepts `undefined` — lets callers spread their own
  // potentially-undefined props in without conditional construction.
  readonly silent?: boolean | undefined;
  readonly stream?: LogStream | undefined;
  readonly errStream?: LogStream | undefined;
  // Override TTY detection (defaults to `stream.isTTY`). Useful for tests.
  readonly tty?: boolean | undefined;
  // Override colour rendering (defaults to TTY). Disable when the
  // consumer wants plain-text on a TTY for screenshots, etc.
  readonly color?: boolean | undefined;
}

export function createLogger(opts: CreateLoggerOptions = {}): Logger {
  const out = opts.stream ?? process.stdout;
  const err = opts.errStream ?? process.stderr;
  const tty = opts.tty ?? Boolean(out.isTTY);
  const color = opts.color ?? tty;
  const silent = Boolean(opts.silent);

  const c = makeColorizers(color);

  function writeOut(line: string): void {
    if (silent) return;
    out.write(line);
  }
  function writeErr(line: string): void {
    if (silent) return;
    err.write(line);
  }

  return {
    // `step` is the build-pipeline cadence line ("compose: up X",
    // "asciinema: 2 recipe(s), 12s"). Gets the `[deckbake]` prefix so
    // these stay distinguishable from scaffold output when both
    // commands log to the same shell.
    step(msg) {
      writeOut(`${c.dim(PREFIX)} ${msg}\n`);
    },
    // `info` is the no-prefix neutral line, used by scaffold commands
    // (init/add/remove) whose output isn't part of the build pipeline.
    info(msg) {
      writeOut(`${msg}\n`);
    },
    success(msg) {
      writeOut(`  ${c.green('✓')} ${msg}\n`);
    },
    notice(msg) {
      writeOut(`  ${c.yellow('⚠')} ${msg}\n`);
    },
    warn(msg) {
      writeErr(`${c.dim(PREFIX)} ${c.yellow('warn:')} ${msg}\n`);
    },
    error(msg) {
      writeErr(`${c.dim(PREFIX)} ${c.red('error:')} ${msg}\n`);
    },
    section(title) {
      writeOut(`\n${c.blue('───')} ${c.bold(title)} ${c.blue('───')}\n`);
    },
    startTask(taskOpts) {
      return makeTaskHandle({
        opts: taskOpts,
        out,
        err,
        tty,
        color,
        silent,
        c,
      });
    },
  };
}

interface TaskHandleArgs {
  readonly opts: TaskOptions;
  readonly out: LogStream;
  readonly err: LogStream;
  readonly tty: boolean;
  readonly color: boolean;
  readonly silent: boolean;
  readonly c: Colorizers;
}

function makeTaskHandle(args: TaskHandleArgs): TaskHandle {
  const { opts, out, err, tty, silent, c } = args;
  const startedAt = performance.now();
  let label = opts.label;
  let done = false;
  let frame = 0;
  let timer: NodeJS.Timeout | undefined;
  let currentDetail = '';
  let hasSubRow = false;

  const counter =
    typeof opts.index === 'number' && typeof opts.total === 'number'
      ? `[${opts.index}/${opts.total}]`
      : '';
  const kindTag = opts.kind ? c.dim(`[${opts.kind}]`) : '';

  function renderRow(glyph: string): string {
    const elapsed = formatElapsed(performance.now() - startedAt);
    const parts: string[] = [];
    if (counter) parts.push(c.dim(counter));
    parts.push(glyph);
    parts.push(label);
    if (kindTag) parts.push(kindTag);
    parts.push(c.dim(elapsed));
    return parts.join(' ');
  }

  function renderSub(): string {
    // Just indent + dim. The caller owns the glyph (recipes use `›` for
    // typed commands, `·` for assertions, etc. — keeping the logger
    // glyph-free lets each recipe pick what reads best).
    return `      ${c.dim(currentDetail)}`;
  }

  // TTY paint pass — repaints main row (+ optional sub-row) in place
  // via \r + CSI clear-line. When `currentDetail` is set, takes two
  // lines on screen; otherwise one.
  function paint(glyph: string): void {
    if (silent || done) return;
    const main = renderRow(glyph);
    if (currentDetail) {
      if (hasSubRow) {
        // Both rows live: move up to main row, repaint both.
        out.write(`\x1b[1A${CLEAR_LINE}${main}\n${CLEAR_LINE}${renderSub()}`);
      } else {
        // First detail tick — extend layout to two rows.
        out.write(`${CLEAR_LINE}${main}\n${renderSub()}`);
        hasSubRow = true;
      }
    } else {
      out.write(`${CLEAR_LINE}${main}`);
    }
  }

  function tick(): void {
    if (silent || done) return;
    const glyph = c.cyan(SPINNER_FRAMES[frame % SPINNER_FRAMES.length] ?? '');
    paint(glyph);
    frame++;
  }

  if (!silent) {
    if (tty) {
      tick();
      timer = setInterval(tick, SPINNER_INTERVAL_MS);
      // Don't keep the event loop alive just for the spinner.
      timer.unref?.();
    } else {
      // Non-TTY: emit a single "start" line. The succeed/fail line
      // closes the task.
      out.write(`${renderRow(c.dim('start'))}\n`);
    }
  }

  function stop(finalGlyph: string, opts2?: { failError?: Error }): void {
    if (done) return;
    done = true;
    if (timer) clearInterval(timer);
    if (silent) return;
    if (tty) {
      const main = renderRow(finalGlyph);
      if (hasSubRow) {
        // Move up to main row, repaint it final, then clear sub-row.
        out.write(`\x1b[1A${CLEAR_LINE}${main}\n${CLEAR_LINE}\n`);
      } else {
        out.write(`${CLEAR_LINE}${main}\n`);
      }
    } else {
      out.write(`${renderRow(finalGlyph)}\n`);
    }
    if (opts2?.failError) {
      const indent = '      ';
      const lines = String(opts2.failError.message ?? opts2.failError)
        .split('\n')
        .filter((l) => l.length > 0);
      for (const line of lines) {
        err.write(`${indent}${c.red('→')} ${line}\n`);
      }
    }
  }

  return {
    update(nextLabel) {
      if (nextLabel) label = nextLabel;
      if (tty) tick();
    },
    detail(line) {
      if (silent || done) return;
      currentDetail = line;
      if (tty) {
        // Repaint immediately so the user sees the sub-step land without
        // waiting for the next spinner tick (80ms feels laggy on fast
        // recipes).
        const glyph = c.cyan(
          SPINNER_FRAMES[frame % SPINNER_FRAMES.length] ?? '',
        );
        paint(glyph);
      } else {
        // Non-TTY: each detail is its own grep-able line. No glyph from
        // the logger — caller's text appears verbatim under the
        // counter-aligned indent.
        const prefix = counter ? `${counter}       ` : '       ';
        out.write(`${prefix}${c.dim(line)}\n`);
      }
    },
    succeed(nextLabel) {
      if (nextLabel) label = nextLabel;
      stop(c.green('✓'));
    },
    fail(nextLabel, err2) {
      if (nextLabel) label = nextLabel;
      stop(c.red('✗'), err2 ? { failError: err2 } : undefined);
    },
  };
}

interface Colorizers {
  red: (s: string) => string;
  green: (s: string) => string;
  yellow: (s: string) => string;
  blue: (s: string) => string;
  cyan: (s: string) => string;
  dim: (s: string) => string;
  bold: (s: string) => string;
}

function makeColorizers(enabled: boolean): Colorizers {
  if (!enabled) {
    const identity = (s: string) => s;
    return {
      red: identity,
      green: identity,
      yellow: identity,
      blue: identity,
      cyan: identity,
      dim: identity,
      bold: identity,
    };
  }
  return {
    red: (s) => `${C_RED}${s}${RESET}`,
    green: (s) => `${C_GREEN}${s}${RESET}`,
    yellow: (s) => `${C_YELLOW}${s}${RESET}`,
    blue: (s) => `${C_BLUE}${s}${RESET}`,
    cyan: (s) => `${ESC}36m${s}${RESET}`,
    dim: (s) => `${C_DIM}${s}${RESET}`,
    bold: (s) => `${ESC}1m${s}${RESET}`,
  };
}

function formatElapsed(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)}s`;
  if (ms < 60_000) return `${Math.round(ms / 1000)}s`;
  const seconds = Math.round(ms / 1000);
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  if (m < 60) return `${m}m ${s}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}
