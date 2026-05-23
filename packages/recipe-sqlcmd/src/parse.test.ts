import { describe, expect, it } from 'vitest';
import {
  assertExpects,
  parseSqlcmdOutput,
  splitSqlAndAssertions,
} from './parse.js';

describe('splitSqlAndAssertions', () => {
  it('separates query lines from -- expect: lines', () => {
    const raw = [
      'SELECT name FROM sys.databases',
      '-- expect: master',
      '  -- expect:   trailing spaces  ',
      'ORDER BY name',
    ].join('\n');
    const { query, expects } = splitSqlAndAssertions(raw);
    expect(query).toBe('SELECT name FROM sys.databases\nORDER BY name');
    expect(expects).toEqual(['master', 'trailing spaces']);
  });

  it('returns empty expects when none present', () => {
    const { query, expects } = splitSqlAndAssertions('SELECT 1');
    expect(query).toBe('SELECT 1');
    expect(expects).toEqual([]);
  });

  it('handles CRLF input', () => {
    const raw = 'SELECT 1\r\n-- expect: 1\r\n';
    const { query, expects } = splitSqlAndAssertions(raw);
    expect(query).toBe('SELECT 1');
    expect(expects).toEqual(['1']);
  });
});

describe('parseSqlcmdOutput', () => {
  it('parses columns + rows with the typical separator row', () => {
    const stdout = [
      'name                   | id   ',
      '---------------------- | -----',
      'master                 | 1    ',
      'Mpleo_feature_costs    | 7    ',
      '',
      '(2 rows affected)',
    ].join('\n');
    const parsed = parseSqlcmdOutput(stdout);
    expect(parsed.columns).toEqual(['name', 'id']);
    expect(parsed.rows).toEqual([
      ['master', '1'],
      ['Mpleo_feature_costs', '7'],
    ]);
  });

  it('handles output with no separator row', () => {
    const stdout = ['name', 'master', '(1 rows affected)'].join('\n');
    const parsed = parseSqlcmdOutput(stdout);
    expect(parsed.columns).toEqual(['name']);
    expect(parsed.rows).toEqual([['master']]);
  });

  it('drops the footer line', () => {
    const stdout = [
      'col',
      '-----',
      'a',
      '(1 row affected)',
      'lingering junk that should be ignored',
    ].join('\n');
    const parsed = parseSqlcmdOutput(stdout);
    expect(parsed.rows).toEqual([['a']]);
  });

  it('returns empty for empty stdout', () => {
    expect(parseSqlcmdOutput('')).toEqual({ columns: [], rows: [] });
  });
});

describe('assertExpects', () => {
  it('passes when every expect matches a cell substring', () => {
    expect(() =>
      assertExpects(
        [
          ['master', '1'],
          ['Mpleo_costs', '7'],
        ],
        ['master', 'Mpleo'],
      ),
    ).not.toThrow();
  });

  it('throws listing the missed expectations', () => {
    expect(() =>
      assertExpects([['master', '1']], ['master', 'not-there']),
    ).toThrow(/not-there/);
  });

  it('is a no-op with no expects', () => {
    expect(() => assertExpects([['a']], [])).not.toThrow();
  });
});
