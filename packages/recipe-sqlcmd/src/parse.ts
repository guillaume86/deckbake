// SQL recipe helpers — pure functions, no I/O.
// Lifted from mpleo-demos/runner/exec/sql.ts; trimmed for the deckbake
// contract (the inline `-- expect:` convention is preserved verbatim so
// existing tape decks port without edits).

export interface SplitSql {
  readonly query: string;
  readonly expects: readonly string[];
}

// Pull `-- expect: <substring>` lines out of the raw source; everything
// else is the query. The expects are substrings; `assertExpects` accepts
// a match anywhere in any cell of any row.
export function splitSqlAndAssertions(raw: string): SplitSql {
  const queryLines: string[] = [];
  const expects: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^\s*--\s*expect:\s*(.*?)\s*$/);
    if (m && m[1] !== undefined) {
      expects.push(m[1]);
    } else {
      queryLines.push(line);
    }
  }
  return { query: queryLines.join('\n').trim(), expects };
}

export interface SqlcmdParsed {
  readonly columns: readonly string[];
  readonly rows: readonly (readonly string[])[];
}

// Parse `sqlcmd -s "|" -W` output into { columns, rows }. The separator
// and footer lines vary across SQL Server versions; we recognise them by
// shape, not exact text.
export function parseSqlcmdOutput(stdout: string): SqlcmdParsed {
  const lines = stdout
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+$/u, ''))
    .filter((l) => l.length > 0);

  // Footer like "(2 rows affected)" — drop everything from there on.
  const footerIdx = lines.findIndex((l) => /^\(\d+ rows? affected\)$/.test(l));
  const end = footerIdx >= 0 ? footerIdx : lines.length;
  const body = lines.slice(0, end);
  if (body.length === 0) return { columns: [], rows: [] };

  const header = body[0];
  if (header === undefined) return { columns: [], rows: [] };
  const columns = header.split('|').map((s) => s.trim());

  // Separator row: only -, |, +, whitespace.
  let startRow = 1;
  const second = body[1];
  if (second !== undefined && /^[-|+\s]+$/.test(second)) startRow = 2;

  const rows = body
    .slice(startRow)
    .map((l) => l.split('|').map((s) => s.trim()));

  return { columns, rows };
}

export function assertExpects(
  rows: readonly (readonly string[])[],
  expects: readonly string[],
): void {
  const missed: string[] = [];
  for (const expected of expects) {
    const hit = rows.some((row) => row.some((cell) => cell.includes(expected)));
    if (!hit) missed.push(expected);
  }
  if (missed.length > 0) {
    throw new Error(
      `SQL assertion(s) failed:\n${missed
        .map((m) => `  expected: ${m}`)
        .join('\n')}\nreceived rows:\n${rows
        .map((r) => `  ${r.join(' | ')}`)
        .join('\n')}`,
    );
  }
}
