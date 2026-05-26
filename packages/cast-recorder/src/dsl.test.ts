import { describe, expect, it } from 'vitest';
import { parseTape } from './dsl.js';

describe('parseTape', () => {
  it('parses wait directive', () => {
    expect(parseTape('#$ wait 500')).toEqual([{ kind: 'wait', ms: 500 }]);
  });

  it('parses delay directive', () => {
    expect(parseTape('#$ delay 75')).toEqual([{ kind: 'delay', ms: 75 }]);
  });

  it('parses expect directive and decodes escapes', () => {
    expect(parseTape('#$ expect >>>')).toEqual([
      { kind: 'expect', pattern: '>>>' },
    ]);
    expect(parseTape('#$ expect \\$\\s')).toEqual([
      { kind: 'expect', pattern: '\\$\\s' },
    ]);
    expect(parseTape('#$ expect line\\nend')).toEqual([
      { kind: 'expect', pattern: 'line\nend' },
    ]);
  });

  it('parses send + sendcharacter + sendcontrol', () => {
    expect(parseTape('#$ send hello')).toEqual([
      { kind: 'send', text: 'hello' },
    ]);
    expect(parseTape('#$ sendcharacter abc')).toEqual([
      { kind: 'sendCharacter', text: 'abc' },
    ]);
    expect(parseTape('#$ sendcontrol d')).toEqual([
      { kind: 'sendControl', char: 'd' },
    ]);
  });

  it('parses sendarrow with optional count', () => {
    expect(parseTape('#$ sendarrow down')).toEqual([
      { kind: 'sendArrow', direction: 'down', count: 1, enter: false },
    ]);
    expect(parseTape('#$ sendarrow right 3')).toEqual([
      { kind: 'sendArrow', direction: 'right', count: 3, enter: false },
    ]);
    expect(parseTape('#$ sendlinearrow up 2')).toEqual([
      { kind: 'sendArrow', direction: 'up', count: 2, enter: true },
    ]);
  });

  it('ignores comments and blank lines', () => {
    expect(
      parseTape(`
# a comment
# another

#$ wait 100
`),
    ).toEqual([{ kind: 'wait', ms: 100 }]);
  });

  it('treats plain lines as sendLine', () => {
    expect(parseTape('echo hello')).toEqual([
      { kind: 'sendLine', text: 'echo hello' },
    ]);
  });

  it('joins backslash-continued plain lines', () => {
    const out = parseTape('echo one \\\necho two\nfinal');
    expect(out).toEqual([
      { kind: 'sendLine', text: 'echo one \\\necho two' },
      { kind: 'sendLine', text: 'final' },
    ]);
  });

  it('parses marker directive with and without label', () => {
    expect(parseTape('#$ marker step-one')).toEqual([
      { kind: 'marker', label: 'step-one' },
    ]);
    expect(parseTape('#$ marker labelled with spaces')).toEqual([
      { kind: 'marker', label: 'labelled with spaces' },
    ]);
    expect(parseTape('#$ marker')).toEqual([{ kind: 'marker', label: '' }]);
  });

  it('parses the walking-skeleton hello.sh tape', () => {
    const tape = [
      '#!/usr/bin/env bash',
      'echo "hello, deckbake"',
      '#$ wait 600',
      '',
      'uname -srm',
      '#$ wait 600',
      '',
      'date -u',
      '#$ wait 800',
    ].join('\n');
    const out = parseTape(tape);
    expect(out.map((i) => i.kind)).toEqual([
      'sendLine',
      'wait',
      'sendLine',
      'wait',
      'sendLine',
      'wait',
    ]);
  });
});
