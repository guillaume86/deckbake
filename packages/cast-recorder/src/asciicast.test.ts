import { readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AsciicastWriter } from './asciicast.js';

function parseLines(text: string): unknown[] {
  return text
    .trim()
    .split('\n')
    .filter((l) => l.length > 0)
    .map((l) => JSON.parse(l));
}

describe('AsciicastWriter', () => {
  it('writes header + events as JSON lines', async () => {
    const path = join(tmpdir(), `deckbake-asciicast-${Date.now()}.cast`);
    const writer = await AsciicastWriter.open(path, {
      width: 100,
      height: 30,
      timestamp: 1700000000,
    });
    writer.writeOutput('hello\r\n');
    writer.writeOutput('world\r\n');
    await writer.close();

    const text = await readFile(path, 'utf8');
    const lines = parseLines(text);
    expect(lines).toHaveLength(3);

    expect(lines[0]).toMatchObject({
      version: 2,
      width: 100,
      height: 30,
      timestamp: 1700000000,
    });

    const e1 = lines[1] as [number, string, string];
    const e2 = lines[2] as [number, string, string];
    expect(e1[1]).toBe('o');
    expect(e1[2]).toBe('hello\r\n');
    expect(e2[1]).toBe('o');
    expect(e2[2]).toBe('world\r\n');
    expect(typeof e1[0]).toBe('number');
    expect(e2[0]).toBeGreaterThanOrEqual(e1[0]);

    await rm(path, { force: true });
  });

  it('writes marker events as v2 `m` lines', async () => {
    const path = join(tmpdir(), `deckbake-asciicast-${Date.now()}-m.cast`);
    const writer = await AsciicastWriter.open(path, { width: 80, height: 24 });
    writer.writeOutput('before\r\n');
    writer.writeMarker('chapter-one');
    writer.writeOutput('after\r\n');
    writer.writeMarker('');
    await writer.close();

    const text = await readFile(path, 'utf8');
    const lines = parseLines(text);
    const markers = lines.filter(
      (l): l is [number, 'm', string] => Array.isArray(l) && l[1] === 'm',
    );
    expect(markers).toHaveLength(2);
    expect(markers[0]?.[2]).toBe('chapter-one');
    expect(markers[1]?.[2]).toBe('');
    expect(typeof markers[0]?.[0]).toBe('number');

    await rm(path, { force: true });
  });

  it('omits optional env and title when not provided', async () => {
    const path = join(tmpdir(), `deckbake-asciicast-${Date.now()}-2.cast`);
    const writer = await AsciicastWriter.open(path, {
      width: 80,
      height: 24,
    });
    await writer.close();
    const text = await readFile(path, 'utf8');
    const lines = parseLines(text);
    const header = lines[0] as Record<string, unknown>;
    expect(header['env']).toBeUndefined();
    expect(header['title']).toBeUndefined();
    expect(header['timestamp']).toBeTypeOf('number');
    await rm(path, { force: true });
  });
});
