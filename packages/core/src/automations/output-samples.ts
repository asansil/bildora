/**
 * Reads a file a tool wrote once, to suggest what its result declares: the fields of a JSON object,
 * the columns of a CSV file or the keys of `key=value` lines, each with the type its values have.
 * Nothing here is checked against a manifest: the tool editor shows the suggestion for the person
 * to correct.
 */
import { readFile, stat } from 'node:fs/promises';
import { NAME_PATTERN, OUTPUT_FIELDS_MAX } from '@bildora/protocol';
import type {
  ToolCsvColumn,
  ToolKeyValueKey,
  ToolOutputField,
  ToolOutputFieldType,
  ToolOutputValueType,
} from '@bildora/protocol';
import { FormatError, findCsvSeparator, keyValueLines, splitCsv } from './output-formats.js';
import { JSON_OUTPUT_BYTE_LIMIT } from './tool-outputs.js';

/** The formats a sample file can be read in. Console text has no file. */
export type SampleFormat = 'json' | 'csv' | 'keyValue';

export type OutputSample =
  | {
      readonly format: 'json';
      readonly fields: readonly ToolOutputField[];
      /** Keys left out, because their value is not one Bildora reads or their name is not valid. */
      readonly skipped: readonly string[];
    }
  | {
      readonly format: 'csv';
      /** Whether the first row looks like column names rather than data. */
      readonly header: boolean;
      readonly columns: readonly ToolCsvColumn[];
      readonly skipped: readonly string[];
    }
  | {
      readonly format: 'keyValue';
      readonly keys: readonly ToolKeyValueKey[];
      readonly skipped: readonly string[];
    };

const INTEGER = /^[+-]?\d+$/;
const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const BOOLEAN = /^(?:true|false)$/i;
/** `C:\…`, `\\server\…`, `.\…`, `../…` or `/…`: a text that reads as a path. */
const PATH = /^(?:[a-zA-Z]:[\\/]|\\\\|\.{1,2}[\\/]|\/)/;

/**
 * The type every one of the texts can be read as, as core reads them after a run. An empty text
 * fails a typed value, so any empty one makes the type text.
 */
export function guessedType(texts: readonly string[]): ToolOutputValueType {
  const values = texts.map((text) => text.trim());
  if (values.length === 0 || values.some((value) => value === '')) return 'string';
  if (values.every((value) => INTEGER.test(value) && Number.isSafeInteger(Number(value)))) {
    return 'integer';
  }
  if (values.every((value) => NUMBER.test(value) && Number.isFinite(Number(value)))) {
    return 'number';
  }
  if (values.every((value) => BOOLEAN.test(value))) return 'boolean';
  if (values.every((value) => PATH.test(value))) return 'path';
  return 'string';
}

/**
 * A valid name for a heading or key: itself when it is one, otherwise its words joined as
 * `fileName`, and `fallback` when it has none. Never one of `taken`.
 */
export function nameFromText(text: string, fallback: string, taken: readonly string[]): string {
  const trimmed = text.trim();
  let name = trimmed;
  if (!NAME_PATTERN.test(name)) {
    const words = trimmed.split(/[^a-zA-Z0-9]+/).filter((word) => word !== '');
    name = words
      .map((word, index) =>
        index === 0
          ? word.charAt(0).toLowerCase() + word.slice(1)
          : word.charAt(0).toUpperCase() + word.slice(1),
      )
      .join('');
    if (name === '') name = fallback;
    else if (!/^[a-zA-Z]/.test(name)) name = `${fallback}${name}`;
  }
  return uniqueName(name, taken);
}

function uniqueName(base: string, taken: readonly string[]): string {
  if (!taken.includes(base)) return base;
  for (let number = 2; ; number++) {
    const name = `${base}${String(number)}`;
    if (!taken.includes(name)) return name;
  }
}

/**
 * Reads a sample file from disk in a format. Fails with a `FormatError` naming what is wrong when
 * the file is too large, cannot be read or does not hold the format.
 */
export async function readOutputSampleFile(
  format: SampleFormat,
  path: string,
): Promise<OutputSample> {
  let text: string;
  try {
    if ((await stat(path)).size > JSON_OUTPUT_BYTE_LIMIT) {
      throw new FormatError('It is larger than 1 MiB, the most a result can hold');
    }
    text = await readFile(path, 'utf8');
  } catch (error) {
    if (error instanceof FormatError) throw error;
    throw new FormatError('It cannot be read');
  }
  return readOutputSample(format, text);
}

/** Reads a sample file's text in a format, or fails with what is wrong with it. */
export function readOutputSample(format: SampleFormat, text: string): OutputSample {
  switch (format) {
    case 'json':
      return jsonSample(text);
    case 'csv':
      return csvSample(text);
    case 'keyValue':
      return keyValueSample(text);
  }
}

function jsonSample(text: string): OutputSample {
  let value: unknown;
  try {
    value = JSON.parse(text.startsWith('\uFEFF') ? text.slice(1) : text);
  } catch {
    throw new FormatError('It is not valid JSON');
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new FormatError('It does not hold one JSON object');
  }
  const fields: ToolOutputField[] = [];
  const skipped: string[] = [];
  for (const [key, item] of Object.entries(value)) {
    const type = jsonType(item);
    // A JSON field is read by its key, so a key that is not a valid name cannot be declared.
    if (type === undefined || !NAME_PATTERN.test(key) || fields.length >= OUTPUT_FIELDS_MAX) {
      skipped.push(key);
    } else {
      fields.push({ name: key, type, secret: false });
    }
  }
  if (fields.length === 0) throw new FormatError('It has no values Bildora can read');
  return { format: 'json', fields, skipped };
}

function jsonType(value: unknown): ToolOutputFieldType | undefined {
  switch (typeof value) {
    case 'boolean':
      return 'boolean';
    case 'number':
      return Number.isInteger(value) ? 'integer' : 'number';
    case 'string':
      return guessedType([value]) === 'path' ? 'path' : 'string';
    default:
      return Array.isArray(value) && value.every((item) => typeof item !== 'object')
        ? 'list'
        : undefined;
  }
}

function csvSample(text: string): OutputSample {
  const rows = splitCsv(text, findCsvSeparator(text));
  const first = rows[0];
  if (first === undefined) throw new FormatError('It has no rows');
  const data = rows.slice(1);
  const cellsOf = (from: readonly (readonly string[])[], position: number): string[] =>
    from.map((row) => row[position] ?? '');
  // A first row with a number or Yes / No where the rest of its column has one too is data.
  const header =
    data.length === 0
      ? first.every((cell) => guessedType([cell]) === 'string')
      : !first.some((cell, position) => {
          const below = guessedType(cellsOf(data, position));
          return below !== 'string' && below !== 'path' && guessedType([cell]) === below;
        });
  const body = header ? data : rows;
  const columns: ToolCsvColumn[] = [];
  const skipped: string[] = [];
  first.forEach((cell, position) => {
    const heading = header ? cell.trim() : '';
    // A column is found by its heading, so one with none cannot be read.
    if (columns.length >= OUTPUT_FIELDS_MAX || (header && heading === '')) {
      skipped.push(heading || `column ${String(position + 1)}`);
      return;
    }
    const name = nameFromText(
      heading,
      header ? 'column' : `column${String(position + 1)}`,
      columns.map((column) => column.name),
    );
    columns.push({
      name,
      type: guessedType(cellsOf(body, position)),
      ...(header && heading !== name ? { heading } : {}),
    });
  });
  return { format: 'csv', header, columns, skipped };
}

function keyValueSample(text: string): OutputSample {
  const found = keyValueLines(text);
  if (found.size === 0) throw new FormatError('It has no key=value lines');
  const keys: ToolKeyValueKey[] = [];
  const skipped: string[] = [];
  for (const [key, value] of found) {
    if (keys.length >= OUTPUT_FIELDS_MAX) {
      skipped.push(key);
      continue;
    }
    const name = nameFromText(
      key,
      'key',
      keys.map((item) => item.name),
    );
    keys.push({ name, type: guessedType([value]), ...(name === key ? {} : { key }) });
  }
  return { format: 'keyValue', keys, skipped };
}
