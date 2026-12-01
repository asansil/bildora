import { describe, expect, it } from 'vitest';
import {
  CSV_ROW_LIMIT,
  FormatError,
  findCsvSeparator,
  readConsoleValues,
  readCsv,
  readKeyValues,
  splitCsv,
  typedValue,
} from './output-formats.js';

describe('typedValue', () => {
  it.each([
    ['string', ' a b ', ' a b '],
    ['path', 'C:\\out', 'C:\\out'],
    ['integer', ' 42 ', 42],
    ['integer', '-7', -7],
    ['number', '3.5', 3.5],
    ['number', '1e3', 1000],
    ['boolean', 'TRUE', true],
    ['boolean', 'false', false],
  ] as const)('reads a %s from "%s"', (type, text, value) => {
    expect(typedValue(type, text, 'Value')).toEqual(value);
  });

  it.each([
    ['integer', '1.5'],
    ['integer', ''],
    ['integer', '9007199254740993'],
    ['number', '1,5'],
    ['number', 'NaN'],
    ['number', ''],
    ['boolean', 'yes'],
  ] as const)('refuses a %s from "%s", saying what it found', (type, text) => {
    expect(() => typedValue(type, text, 'Value "a"')).toThrow(FormatError);
    expect(() => typedValue(type, text, 'Value "a"')).toThrow(`Value "a" must be`);
  });
});

describe('findCsvSeparator', () => {
  it.each([
    ['a,b,c\n1,2,3', ','],
    ['a;b;c\n1,5;2;3', ';'],
    ['a\tb\n1\t2', '\t'],
    ['a|b\n1|2', '|'],
    ['"x;y",b\n1,2', ','],
    ['single\n1', ','],
  ])('finds the separator of %j', (text, separator) => {
    expect(findCsvSeparator(text)).toBe(separator);
  });
});

describe('splitCsv', () => {
  it('reads quoted cells with separators, quotes and line breaks', () => {
    const text = '\uFEFFname,note\r\n"Smith, J","said ""hi""\nthen left"\r\n\r\nx,""\n';
    expect(splitCsv(text, ',')).toEqual([
      ['name', 'note'],
      ['Smith, J', 'said "hi"\nthen left'],
      ['x', ''],
    ]);
  });

  it('keeps a last row with no line break, and refuses a quote never closed', () => {
    expect(splitCsv('a;b\n1;2', ';')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(() => splitCsv('a,"b\n1,2', ',')).toThrow('never closed');
  });
});

describe('readCsv', () => {
  const columns = [
    { name: 'file', type: 'path', heading: 'File name' },
    { name: 'size', type: 'integer' },
  ] as const;

  it('finds columns by heading, in any order, and gives lists and typed rows', () => {
    const text = 'size,other,File name\n10,x,a.txt\n20,y,b.txt\n';
    const read = readCsv(text, { header: true, columns });
    expect(Object.fromEntries(read.columns)).toEqual({
      file: ['a.txt', 'b.txt'],
      size: ['10', '20'],
    });
    expect(read.rows.map((row) => Object.fromEntries(row))).toEqual([
      { file: 'a.txt', size: 10 },
      { file: 'b.txt', size: 20 },
    ]);
  });

  it('reads columns by position when the first row holds data', () => {
    const plain = columns.map(({ name, type }) => ({ name, type }));
    const read = readCsv('a.txt;10\nb.txt;20', { header: false, separator: ';', columns: plain });
    expect(read.rows).toHaveLength(2);
    expect(read.columns.get('size')).toEqual(['10', '20']);
  });

  it('gives no rows for a file with only its header', () => {
    expect(readCsv('File name,size\n', { header: true, columns }).rows).toEqual([]);
  });

  it.each([
    ['a missing column', 'File name\na.txt', 'It has no column "size"'],
    ['a short row', 'File name,size\na.txt', 'Row 2 has no value for column "size"'],
    ['a value of another type', 'File name,size\na.txt,big', 'Column "size" in row 2 must be'],
  ])('refuses %s', (_name, text, message) => {
    expect(() => readCsv(text, { header: true, columns })).toThrow(message);
  });

  it('refuses more rows than its limit', () => {
    const text = `size\n${'1\n'.repeat(CSV_ROW_LIMIT + 1)}`;
    expect(() =>
      readCsv(text, { header: true, columns: [{ name: 'size', type: 'integer' }] }),
    ).toThrow('more than');
  });
});

describe('readKeyValues', () => {
  const keys = [
    { name: 'version', type: 'string', key: 'build.version' },
    { name: 'passed', type: 'boolean' },
    { name: 'count', type: 'integer' },
  ] as const;

  it('reads keys, skipping comments, taking quotes away and keeping the last line', () => {
    const text = [
      '# written by the tool',
      '; also a comment',
      'build.version = "1.2.0"',
      'passed=false',
      'not a pair',
      'count=1',
      'count = 3',
    ].join('\r\n');
    expect(Object.fromEntries(readKeyValues(text, keys))).toEqual({
      version: '1.2.0',
      passed: false,
      count: 3,
    });
  });

  it('keeps an = inside a value', () => {
    expect(readKeyValues('query=a=b', [{ name: 'query', type: 'string' }]).get('query')).toBe(
      'a=b',
    );
  });

  it('names a missing key as the file writes it', () => {
    expect(() => readKeyValues('passed=true\ncount=1', keys)).toThrow(
      'It has no key "build.version"',
    );
  });
});

describe('readConsoleValues', () => {
  const values = [
    { name: 'total', type: 'integer', after: 'Total:' },
    { name: 'report', type: 'path', after: 'Report written to' },
  ] as const;

  it('reads each value from the last line that has its text', () => {
    const text = 'Total: 1\nworking…\n[12:00] Total: 42\nReport written to C:\\out\\r.html  \n';
    expect(Object.fromEntries(readConsoleValues(text, values))).toEqual({
      total: 42,
      report: 'C:\\out\\r.html',
    });
  });

  it('says which text the tool did not print', () => {
    expect(() => readConsoleValues('Total: 1', values)).toThrow(
      'The tool did not print "Report written to"',
    );
  });
});
