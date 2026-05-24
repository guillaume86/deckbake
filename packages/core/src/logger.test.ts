import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createLogger } from './logger.js';

function fakeStream(opts: { tty?: boolean } = {}): Writable & {
  buffer: string;
  isTTY?: boolean;
} {
  const sink = new Writable({
    write(chunk, _enc, cb) {
      (sink as Writable & { buffer: string }).buffer += String(chunk);
      cb();
    },
  }) as Writable & { buffer: string; isTTY?: boolean };
  sink.buffer = '';
  if (opts.tty !== undefined) sink.isTTY = opts.tty;
  return sink;
}

describe('createLogger', () => {
  it('step() prepends [deckbake] (build pipeline cadence)', () => {
    const out = fakeStream();
    const logger = createLogger({ stream: out, tty: false });
    logger.step('compose: up demo');
    expect(out.buffer).toBe('[deckbake] compose: up demo\n');
  });

  it('info() emits no prefix (scaffold-command output)', () => {
    const out = fakeStream();
    const logger = createLogger({ stream: out, tty: false });
    logger.info("==> added 'build:deck' script");
    expect(out.buffer).toBe("==> added 'build:deck' script\n");
  });

  it('warn() / error() prepend with their tag on stderr', () => {
    const out = fakeStream();
    const err = fakeStream();
    const logger = createLogger({
      stream: out,
      errStream: err,
      tty: false,
    });
    logger.warn('flaky');
    logger.error('bad');
    expect(out.buffer).toBe('');
    expect(err.buffer).toBe('[deckbake] warn: flaky\n[deckbake] error: bad\n');
  });

  it('section() prints a divider header', () => {
    const out = fakeStream();
    const logger = createLogger({ stream: out, tty: false });
    logger.section('Spinning up compose stack');
    expect(out.buffer).toContain('Spinning up compose stack');
    expect(out.buffer).toContain('───');
  });

  it('success() emits indented green-check sub-line', () => {
    const out = fakeStream();
    const logger = createLogger({ stream: out, tty: false });
    logger.success('added to slides.md');
    expect(out.buffer).toBe('  ✓ added to slides.md\n');
  });

  it('notice() emits indented yellow-warning sub-line', () => {
    const out = fakeStream();
    const logger = createLogger({ stream: out, tty: false });
    logger.notice('wrote a commented block');
    expect(out.buffer).toBe('  ⚠ wrote a commented block\n');
  });

  it('silent: true suppresses every stream', () => {
    const out = fakeStream();
    const err = fakeStream();
    const logger = createLogger({
      stream: out,
      errStream: err,
      silent: true,
      tty: false,
    });
    logger.step('a');
    logger.info('b');
    logger.success('s');
    logger.notice('n');
    logger.warn('c');
    logger.error('d');
    logger.section('e');
    const task = logger.startTask({ label: 'f' });
    task.succeed();
    expect(out.buffer).toBe('');
    expect(err.buffer).toBe('');
  });

  it('TTY mode embeds ANSI escape codes in coloured glyphs', () => {
    const out = fakeStream();
    const logger = createLogger({ stream: out, tty: true });
    logger.step('msg');
    // dim prefix wraps [deckbake] with \x1b[2m ... \x1b[0m
    expect(out.buffer).toContain('\x1b[2m');
    expect(out.buffer).toContain('\x1b[0m');
  });

  it('non-TTY mode emits no ANSI codes', () => {
    const out = fakeStream();
    const logger = createLogger({ stream: out, tty: false });
    logger.step('msg');
    logger.section('hdr');
    expect(out.buffer).not.toContain('\x1b[');
  });
});

describe('createLogger.startTask in TTY mode', () => {
  it('emits a final line on succeed() with the check glyph', () => {
    const out = fakeStream();
    const logger = createLogger({ stream: out, tty: true });
    const task = logger.startTask({ label: 'recording' });
    task.succeed();
    expect(out.buffer).toContain('recording');
    expect(out.buffer).toContain('✓');
    // \r clears the spinner row before the final line.
    expect(out.buffer).toContain('\r');
  });

  it('emits the cross glyph + indented error on fail()', () => {
    const out = fakeStream();
    const err = fakeStream();
    const logger = createLogger({
      stream: out,
      errStream: err,
      tty: true,
    });
    const task = logger.startTask({ label: 'recording' });
    task.fail(undefined, new Error('boom\nsecond line'));
    expect(out.buffer).toContain('✗');
    // → glyph is wrapped in red ANSI codes in TTY mode; assert the
    // payload reaches stderr regardless of decoration.
    expect(err.buffer).toContain('boom');
    expect(err.buffer).toContain('second line');
  });

  it('renders [x/y] counter when index + total are set', () => {
    const out = fakeStream();
    const logger = createLogger({ stream: out, tty: true });
    const task = logger.startTask({
      label: 'slide 2 hello',
      index: 2,
      total: 8,
      kind: 'asciinema',
    });
    task.succeed();
    expect(out.buffer).toContain('[2/8]');
    expect(out.buffer).toContain('[asciinema]');
  });
});

describe('createLogger.startTask.detail()', () => {
  it('emits an indented `[x/y]` sub-line in non-TTY mode', () => {
    const out = fakeStream();
    const logger = createLogger({ stream: out, tty: false });
    const task = logger.startTask({ label: 'rec', index: 2, total: 8 });
    task.detail('› git switch master');
    task.detail('· expect /(master)/');
    task.succeed();
    const lines = out.buffer.split('\n').filter((l) => l.length > 0);
    expect(lines.some((l) => l.includes('› git switch master'))).toBe(true);
    expect(lines.some((l) => l.includes('· expect /(master)/'))).toBe(true);
    // No \r — non-TTY mode never overwrites.
    expect(out.buffer).not.toContain('\r');
  });

  it('writes a sub-row in TTY mode (renders the most recent detail)', () => {
    const out = fakeStream();
    const logger = createLogger({ stream: out, tty: true });
    const task = logger.startTask({ label: 'rec' });
    task.detail('› running step 1');
    task.detail('› running step 2');
    task.succeed();
    // Most recent detail string appears in the cumulative output.
    expect(out.buffer).toContain('running step 2');
  });

  it('silent: true drops detail() calls', () => {
    const out = fakeStream();
    const logger = createLogger({ stream: out, silent: true, tty: false });
    const task = logger.startTask({ label: 'rec' });
    task.detail('› anything');
    task.succeed();
    expect(out.buffer).toBe('');
  });
});

describe('createLogger.startTask in non-TTY mode', () => {
  it('emits a start line, then a succeed line — no \\r overwrite', () => {
    const out = fakeStream();
    const logger = createLogger({ stream: out, tty: false });
    const task = logger.startTask({ label: 'recording', index: 1, total: 4 });
    task.succeed();
    expect(out.buffer).not.toContain('\r');
    const lines = out.buffer.split('\n').filter((l) => l.length > 0);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('start');
    expect(lines[1]).toContain('✓');
    expect(lines[1]).toContain('recording');
    expect(lines[0]).toContain('[1/4]');
    expect(lines[1]).toContain('[1/4]');
  });

  it('emits a start line + a fail line with indented error', () => {
    const out = fakeStream();
    const err = fakeStream();
    const logger = createLogger({
      stream: out,
      errStream: err,
      tty: false,
    });
    const task = logger.startTask({
      label: 'cost-centers',
      index: 4,
      total: 8,
    });
    task.fail(undefined, new Error('synth.failed.webm written'));
    const errLines = err.buffer.split('\n').filter((l) => l.length > 0);
    expect(errLines).toHaveLength(1);
    expect(errLines[0]).toContain('→ synth.failed.webm written');
    expect(out.buffer).toContain('✗');
  });
});
