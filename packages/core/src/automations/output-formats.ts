/**
 * Reads the text formats a tool can leave values in besides JSON: CSV, `key=value` lines and values
 * printed in its console. Each value is checked against its declared type.
 */
import { CSV_SEPARATORS } from '@bildora/protocol';
import type {
  CsvSeparator,
  RuntimeValue,
  ToolConsoleValue,
  ToolCsvColumn,
  ToolKeyValueKey,
  ToolOutputValueType,
} from '@bildora/protocol';

/** Rows a CSV output may hold, as many as the items of a list. */
export const CSV_ROW_LIMIT = 10_000;

/** A text that does not hold what the manifest declares. Its message names what is wrong. */
export class FormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FormatError';
  }
}

const INTEGER = /^[+-]?\d+$/;
const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

/** Turns a text into a value of its declared type. `what` names the value in the message. */
export function typedValue(type: ToolOutputValueType, text: string, what: string): RuntimeValue {
  const trimmed = text.trim();
  switch (type) {
    case 'string':
    case 'path':
      return text;
    case 'integer': {
      const value = Number(trimmed);
      if (!INTEGER.test(trimmed) || !Number.isSafeInteger(value)) {
        throw new FormatError(`${what} must be a whole number, not "${trimmed}"`);
      }
      return value;
    }
    case 'number': {
      const value = Number(trimmed);
      if (!NUMBER.test(trimmed) || !Number.isFinite(value)) {
        throw new FormatError(`${what} must be a number, not "${trimmed}"`);
      }
      return value;
    }
    case 'boolean': {
      const lower = trimmed.toLowerCase();
      if (lower === 'true') return true;
      if (lower === 'false') return false;
      throw new FormatError(`${what} must be true or false, not "${trimmed}"`);
    }
  }
}

function withoutByteOrderMark(text: string): string {
  return text.startsWith('﻿') ? text.slice(1) : text;
}

/** The separator the first line uses most, outside quotes. A comma when it uses none. */
export function findCsvSeparator(text: string): CsvSeparator {
  const counts = new Map<string, number>();
  let quoted = false;
  for (const character of withoutByteOrderMark(text)) {
    if (character === '"') quoted = !quoted;
    else if (!quoted && (character === '\n' || character === '\r')) break;
    else if (!quoted) counts.set(character, (counts.get(character) ?? 0) + 1);
  }
  let found: CsvSeparator = ',';
  for (const separator of CSV_SEPARATORS) {
    if ((counts.get(separator) ?? 0) > (counts.get(found) ?? 0)) found = separator;
  }
  return found;
}

/**
 * Splits CSV text into rows of cells: a quoted cell may hold the separator, line breaks and `""`
 * for a quote. Empty lines are skipped.
 */
export function splitCsv(text: string, separator: CsvSeparator): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  // Whether the cell, or the row, had quotes: `""` alone is an empty cell, not an empty line.
  let wasQuoted = false;
  let wasQuotedRow = false;
  const source = withoutByteOrderMark(text);

  const endCell = (): void => {
    row.push(cell);
    cell = '';
    wasQuoted = false;
  };
  const endRow = (): void => {
    endCell();
    // A line with nothing on it is not a row.
    if (row.length > 1 || row[0] !== '' || wasQuotedRow) rows.push(row);
    row = [];
    wasQuotedRow = false;
  };

  for (let index = 0; index < source.length; index += 1) {
    const character = source.charAt(index);
    if (quoted) {
      if (character !== '"') cell += character;
      else if (source.charAt(index + 1) === '"') {
        cell += '"';
        index += 1;
      } else quoted = false;
      continue;
    }
    if (character === '"' && cell === '' && !wasQuoted) {
      quoted = true;
      wasQuoted = true;
      wasQuotedRow = true;
    } else if (character === separator) endCell();
    else if (character === '\n') endRow();
    else if (character === '\r') {
      if (source.charAt(index + 1) === '\n') index += 1;
      endRow();
    } else cell += character;
  }
  if (quoted) throw new FormatError('A quoted cell is never closed');
  if (cell !== '' || row.length > 0 || wasQuoted) endRow();
  return rows;
}

/** What a CSV output leaves: each column as a list of texts, and the rows with typed values. */
export interface CsvValues {
  readonly columns: ReadonlyMap<string, readonly string[]>;
  readonly rows: readonly ReadonlyMap<string, RuntimeValue>[];
}

/** Reads CSV text, finding each declared column by its heading or, without a header, by position. */
export function readCsv(
  text: string,
  declared: {
    readonly header: boolean;
    readonly separator?: CsvSeparator | undefined;
    readonly columns: readonly ToolCsvColumn[];
  },
): CsvValues {
  const rows = splitCsv(text, declared.separator ?? findCsvSeparator(text));
  const headings = declared.header ? rows.shift() : undefined;
  if (rows.length > CSV_ROW_LIMIT) {
    throw new FormatError(`It holds more than ${String(CSV_ROW_LIMIT)} rows`);
  }
  const positions = declared.columns.map((column, position) => {
    if (headings === undefined) return position;
    const heading = column.heading ?? column.name;
    const found = headings.findIndex((cell) => cell.trim() === heading);
    if (found === -1) throw new FormatError(`It has no column "${heading}"`);
    return found;
  });

  const typed = rows.map((cells, index) => {
    // People count rows from 1, and the first row they see is the header when there is one.
    const line = index + 1 + (headings === undefined ? 0 : 1);
    return new Map(
      declared.columns.map((column, position) => {
        const cell = cells[positions[position] ?? position];
        if (cell === undefined) {
          throw new FormatError(`Row ${String(line)} has no value for column "${column.name}"`);
        }
        const what = `Column "${column.name}" in row ${String(line)}`;
        return [column.name, typedValue(column.type, cell, what)];
      }),
    );
  });
  const columns = new Map(
    declared.columns.map(({ name }) => [name, typed.map((row) => String(row.get(name)))]),
  );
  return { columns, rows: typed };
}

/** Takes away one pair of quotes around a value, as `.env` and properties files often write. */
function unquoted(value: string): string {
  const quote = value.charAt(0);
  return value.length >= 2 && (quote === '"' || quote === "'") && value.endsWith(quote)
    ? value.slice(1, -1)
    : value;
}

/**
 * The pairs of `key=value` lines. Blank lines and lines starting with `#` or `;` are skipped, one
 * pair of quotes comes off a value, and the last line of a key wins.
 */
export function keyValueLines(text: string): ReadonlyMap<string, string> {
  const found = new Map<string, string>();
  for (const line of withoutByteOrderMark(text).split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#') || trimmed.startsWith(';')) continue;
    const equals = trimmed.indexOf('=');
    if (equals <= 0) continue;
    found.set(trimmed.slice(0, equals).trim(), unquoted(trimmed.slice(equals + 1).trim()));
  }
  return found;
}

/** Reads `key=value` lines, each declared key with its type. */
export function readKeyValues(
  text: string,
  keys: readonly ToolKeyValueKey[],
): ReadonlyMap<string, RuntimeValue> {
  const found = keyValueLines(text);
  return new Map(
    keys.map((declared) => {
      const key = declared.key ?? declared.name;
      const value = found.get(key);
      if (value === undefined) throw new FormatError(`It has no key "${key}"`);
      return [declared.name, typedValue(declared.type, value, `Key "${key}"`)];
    }),
  );
}

/** Reads values printed in a console, each from the last line that has the text before it. */
export function readConsoleValues(
  text: string,
  values: readonly ToolConsoleValue[],
): ReadonlyMap<string, RuntimeValue> {
  const lines = text.split(/\r?\n/);
  return new Map(
    values.map((declared) => {
      const line = lines.findLast((candidate) => candidate.includes(declared.after));
      if (line === undefined) {
        throw new FormatError(`The tool did not print "${declared.after}"`);
      }
      const value = line.slice(line.indexOf(declared.after) + declared.after.length).trim();
      return [declared.name, typedValue(declared.type, value, `Value "${declared.name}"`)];
    }),
  );
}
