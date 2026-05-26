// Tape DSL parser. Direct port of asciinema-automation 0.2.x's parse.py,
// preserving directive syntax verbatim so existing tape files (mpleo-demos,
// walking-skeleton) work unchanged.
//
// Directive grammar (lines starting with `#$ `):
//   #$ wait <ms>                      change inter-instruction delay
//   #$ delay <ms>                     change per-keystroke delay
//   #$ expect <regex>                 wait for pty output matching regex
//   #$ send <text>                    type text char-by-char (no newline)
//   #$ sendcharacter <text>           send text raw, no delay
//   #$ sendcontrol <char>             send Ctrl-<char> (e.g. `c`, `d`)
//   #$ sendarrow up|down|left|right [N]      send arrow N times (default 1)
//   #$ sendlinearrow up|down|left|right [N]  same + Enter after
//   #$ marker [label]                 write an asciicast v2 `m` event
// Plain non-directive non-comment lines: typed char-by-char + newline.
// Backslash continuation (`\` at line end) joins with the next line.
// Lines starting with `#` (not `#$`) are comments and ignored.
// Blank lines are ignored.

export type Instruction =
  | { readonly kind: 'wait'; readonly ms: number }
  | { readonly kind: 'delay'; readonly ms: number }
  | { readonly kind: 'expect'; readonly pattern: string }
  | { readonly kind: 'send'; readonly text: string }
  | { readonly kind: 'sendCharacter'; readonly text: string }
  | { readonly kind: 'sendControl'; readonly char: string }
  | {
      readonly kind: 'sendArrow';
      readonly direction: ArrowDirection;
      readonly count: number;
      readonly enter: boolean;
    }
  | { readonly kind: 'sendLine'; readonly text: string }
  | { readonly kind: 'marker'; readonly label: string };

export type ArrowDirection = 'up' | 'down' | 'left' | 'right';

export interface ParseTapeOptions {
  readonly source?: string;
}

const WAIT_RE = /^#\$ wait (\d+)(?!\S)/;
const DELAY_RE = /^#\$ delay (\d+)(?!\S)/;
const SENDCONTROL_RE = /^#\$ sendcontrol (.)(?!\S)/;
const SENDCHARACTER_RE = /^#\$ sendcharacter (.*)(?!\S)/;
const EXPECT_RE = /^#\$ expect (.*)(?!\S)/;
const SEND_RE = /^#\$ send (.*)(?!\S)/;
const SENDARROW_RE = /^#\$ sendarrow (down|up|left|right)(?:\s(\d+))?(?!\S)/;
const SENDLINEARROW_RE =
  /^#\$ sendlinearrow (down|up|left|right)(?:\s(\d+))?(?!\S)/;
const MARKER_RE = /^#\$ marker(?:\s+(.*))?$/;

export function parseTape(
  content: string,
  _opts?: ParseTapeOptions,
): Instruction[] {
  const instructions: Instruction[] = [];
  let pending = '';

  for (const rawLine of content.split(/\r?\n/)) {
    if (rawLine.trim().length === 0) continue;
    const line = rawLine.replace(/\s+$/, '');

    const parsed = parseLine(line);
    if (parsed) {
      instructions.push(parsed);
      continue;
    }
    if (line.startsWith('#')) continue;

    if (line.endsWith('\\')) {
      pending += `${line}\n`;
      continue;
    }
    instructions.push({ kind: 'sendLine', text: pending + line });
    pending = '';
  }

  return instructions;
}

function parseLine(line: string): Instruction | null {
  const wait = WAIT_RE.exec(line);
  if (wait) return { kind: 'wait', ms: Number(wait[1]) };

  const delay = DELAY_RE.exec(line);
  if (delay) return { kind: 'delay', ms: Number(delay[1]) };

  const sendcontrol = SENDCONTROL_RE.exec(line);
  if (sendcontrol) {
    return { kind: 'sendControl', char: sendcontrol[1] ?? '' };
  }

  const sendcharacter = SENDCHARACTER_RE.exec(line);
  if (sendcharacter) {
    return {
      kind: 'sendCharacter',
      text: decodeEscapes(sendcharacter[1] ?? ''),
    };
  }

  const sendarrow = SENDARROW_RE.exec(line);
  if (sendarrow) {
    return {
      kind: 'sendArrow',
      direction: sendarrow[1] as ArrowDirection,
      count: sendarrow[2] ? Number(sendarrow[2]) : 1,
      enter: false,
    };
  }

  const sendlinearrow = SENDLINEARROW_RE.exec(line);
  if (sendlinearrow) {
    return {
      kind: 'sendArrow',
      direction: sendlinearrow[1] as ArrowDirection,
      count: sendlinearrow[2] ? Number(sendlinearrow[2]) : 1,
      enter: true,
    };
  }

  const expect = EXPECT_RE.exec(line);
  if (expect) {
    return { kind: 'expect', pattern: decodeEscapes(expect[1] ?? '') };
  }

  const send = SEND_RE.exec(line);
  if (send) {
    return { kind: 'send', text: decodeEscapes(send[1] ?? '') };
  }

  const marker = MARKER_RE.exec(line);
  if (marker) {
    return { kind: 'marker', label: marker[1] ?? '' };
  }

  return null;
}

// Mirrors Python's codecs.decode(s, 'unicode-escape') for the directive
// values — the tape DSL lets users embed \n, \t, \x1b, \033, etc. inside
// `#$ expect` / `#$ send` arguments.
const ESCAPE_RE =
  /\\(U[0-9a-fA-F]{8}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[0-7]{1,3}|[\\'"abfnrtv])/g;

function decodeEscapes(s: string): string {
  return s.replace(ESCAPE_RE, (_, seq: string) => {
    if (seq.startsWith('U') || seq.startsWith('u') || seq.startsWith('x')) {
      return String.fromCodePoint(parseInt(seq.slice(1), 16));
    }
    if (/^[0-7]+$/.test(seq)) {
      return String.fromCodePoint(parseInt(seq, 8));
    }
    switch (seq) {
      case '\\':
        return '\\';
      case "'":
        return "'";
      case '"':
        return '"';
      case 'a':
        return '\x07';
      case 'b':
        return '\b';
      case 'f':
        return '\f';
      case 'n':
        return '\n';
      case 'r':
        return '\r';
      case 't':
        return '\t';
      case 'v':
        return '\v';
      default:
        return seq;
    }
  });
}
