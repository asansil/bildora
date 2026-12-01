import { outputKind } from '@bildora/protocol';
import type { CsvSeparator, ToolOutput, ToolOutputFieldType } from '@bildora/protocol';
import type { SampleItems } from '../../shared/ipc-contract.js';
import { uniqueName } from './parameter-draft.js';

/** What a result is in the editor: a file, a folder, data, or the value of a setting (no new ones). */
export type ResultKind = 'file' | 'folder' | 'data' | 'setting';

/** The kinds a person can choose. A setting's value is offered without a result of its own. */
export const RESULT_KINDS = ['file', 'folder', 'data'] as const;

/** How a Data result is read: from a file in three formats, or from what the console printed. */
export const DATA_FORMATS = ['json', 'csv', 'keyValue', 'console'] as const;
export type DataFormat = (typeof DATA_FORMATS)[number];

/**
 * One value a Data result gives later blocks, the same shape for every format: a JSON field, a
 * CSV column, a key or a console value. Each format writes only the keys it knows.
 */
export interface ResultItem {
  readonly name: string;
  readonly type: ToolOutputFieldType;
  readonly description?: string | undefined;
  /** JSON only, and only for text. */
  readonly secret?: boolean | undefined;
  /** CSV with a header: the column's name in the first row, when it differs from `name`. */
  readonly heading?: string | undefined;
  /** Key = value: the key as the file writes it, when it differs from `name`. */
  readonly key?: string | undefined;
  /** Console: the text that comes before the value. */
  readonly after?: string | undefined;
}

type Fields = Record<string, unknown>;

export function resultKind(output: ToolOutput): ResultKind {
  switch (outputKind(output)) {
    case 'param':
      return 'setting';
    case 'path':
      return 'pick' in output && output.pick === 'folder' ? 'folder' : 'file';
    default:
      return 'data';
  }
}

export function dataFormat(output: ToolOutput): DataFormat | undefined {
  const kind = outputKind(output);
  return kind === 'param' || kind === 'path' ? undefined : kind;
}

/** The file or folder a result names, or nothing for console values and settings. */
export function resultPath(output: ToolOutput): string | undefined {
  if ('path' in output) return output.path;
  if ('json' in output) return output.json;
  if ('csv' in output) return output.csv;
  if ('keyValue' in output) return output.keyValue;
  return undefined;
}

/** The values a Data result declares, in order; none for the other kinds. */
export function resultItems(output: ToolOutput): readonly ResultItem[] {
  if ('json' in output) return output.fields;
  if ('csv' in output) return output.columns;
  if ('keyValue' in output) return output.keys;
  if ('console' in output) return output.console;
  return [];
}

/** The keys an item keeps in each format, besides name, type and description. */
const ITEM_KEYS: Record<DataFormat, readonly (keyof ResultItem)[]> = {
  json: ['secret'],
  csv: ['heading'],
  keyValue: ['key'],
  console: ['after'],
};

/** The key that holds the items in each format. */
const ITEMS_KEY = { json: 'fields', csv: 'columns', keyValue: 'keys', console: 'console' } as const;

/** An item as `format` writes it: a list becomes text outside JSON, and an `after` is never empty. */
function itemFor(item: ResultItem, format: DataFormat): Fields {
  const next: Fields = {
    name: item.name,
    type: format !== 'json' && item.type === 'list' ? 'string' : item.type,
  };
  if (item.description !== undefined) next['description'] = item.description;
  for (const key of ITEM_KEYS[format]) {
    if (item[key] !== undefined) next[key] = item[key];
  }
  if (format === 'json') next['secret'] = next['type'] === 'string' && item.secret === true;
  if (format === 'console' && item.after === undefined) next['after'] = `${item.name}:`;
  return next;
}

/** The common keys of every result. */
function base(output: ToolOutput): Fields {
  return {
    name: output.name,
    ...(output.description === undefined ? {} : { description: output.description }),
  };
}

/** The file a new Data result reads by default, by format. */
const DEFAULT_PATHS: Record<Exclude<DataFormat, 'console'>, string> = {
  json: 'result.json',
  csv: 'result.csv',
  keyValue: 'result.ini',
};

/** A first value for a Data result, so the file says what it reads from the start. */
function firstItem(format: DataFormat): ResultItem {
  return format === 'console'
    ? { name: 'value', type: 'string', after: 'Result:' }
    : {
        name: format === 'csv' ? 'column1' : 'count',
        type: format === 'csv' ? 'string' : 'integer',
      };
}

/** A Data result in `format`, with these items and reading `path` when the format has a file. */
function dataResult(
  start: Fields,
  format: DataFormat,
  path: string,
  items: readonly ResultItem[],
  extra: Fields = {},
): ToolOutput {
  const list = (items.length === 0 ? [firstItem(format)] : items).map((item) =>
    itemFor(item, format),
  );
  if (format === 'console') return { ...start, console: list } as ToolOutput;
  return { ...start, [format]: path, ...extra, [ITEMS_KEY[format]]: list } as ToolOutput;
}

/**
 * Changes what a result is, keeping its name, description, path and values where the new kind has
 * room for them.
 */
export function withResultKind(
  output: ToolOutput,
  kind: (typeof RESULT_KINDS)[number],
): ToolOutput {
  if (kind === resultKind(output)) return output;
  const start = base(output);
  const path = resultPath(output) ?? '';
  if (kind === 'file') return { ...start, path } as ToolOutput;
  if (kind === 'folder') return { ...start, path, pick: 'folder' } as ToolOutput;
  return dataResult(start, 'json', path === '' ? DEFAULT_PATHS.json : path, []);
}

/** Changes the format of a Data result, keeping its values and moving a default path along. */
export function withDataFormat(output: ToolOutput, format: DataFormat): ToolOutput {
  const current = dataFormat(output);
  if (current === undefined || current === format) return output;
  const path = resultPath(output);
  const nextPath =
    format === 'console'
      ? ''
      : path === undefined || current === 'console' || path === DEFAULT_PATHS[current]
        ? DEFAULT_PATHS[format]
        : path;
  return dataResult(base(output), format, nextPath, resultItems(output));
}

/** Sets the file or folder a result names. */
export function withResultPath(output: ToolOutput, path: string): ToolOutput {
  const format = dataFormat(output);
  if (format === 'console' || 'param' in output) return output;
  const key = format ?? 'path';
  return { ...output, [key]: path };
}

/** Sets the result's own name or description; an empty description is left out. */
export function withResultText(
  output: ToolOutput,
  key: 'name' | 'description',
  value: string,
): ToolOutput {
  if (key === 'name') return { ...output, name: value };
  const next: Fields = { ...output, description: value };
  if (value === '') delete next['description'];
  return next as ToolOutput;
}

/** Replaces the values of a Data result. */
export function withItems(output: ToolOutput, items: readonly ResultItem[]): ToolOutput {
  const format = dataFormat(output);
  if (format === undefined) return output;
  return {
    ...output,
    [ITEMS_KEY[format]]: items.map((item) => itemFor(item, format)),
  };
}

/** Changes one value of an item, leaving the key out when it is cleared. */
export function withItemField(
  item: ResultItem,
  key: keyof ResultItem,
  value: string | boolean | undefined,
): ResultItem {
  const cleared = value === undefined || (value === '' && key !== 'name');
  const dropsSecret = key === 'type' && value !== 'string';
  const kept = Object.entries(item).filter(
    ([name]) => name !== key && !(dropsSecret && name === 'secret'),
  );
  return Object.fromEntries(cleared ? kept : [...kept, [key, value]]) as unknown as ResultItem;
}

/** A new value at the end, named after the format's word with a number no other value has. */
export function newItem(output: ToolOutput): ResultItem {
  const format = dataFormat(output) ?? 'json';
  const items = resultItems(output);
  const word = { json: 'field', csv: 'column', keyValue: 'key', console: 'value' }[format];
  const name = uniqueName(
    `${word}${String(items.length + 1)}`,
    items.map((item) => item.name),
  );
  return format === 'console'
    ? { name, type: 'string', after: `${name}:` }
    : { name, type: 'string', ...(format === 'json' ? { secret: false } : {}) };
}

/** Whether the first row of a CSV result names its columns. Headings mean nothing without one. */
export function withCsvHeader(output: ToolOutput, header: boolean): ToolOutput {
  if (!('csv' in output)) return output;
  const columns = header
    ? output.columns
    : output.columns.map((column) => {
        const next: Fields = { ...column };
        delete next['heading'];
        return next as (typeof output.columns)[number];
      });
  return { ...output, header, columns };
}

/** Sets the separator of a CSV result, or leaves it out for Bildora to find it. */
export function withCsvSeparator(
  output: ToolOutput,
  separator: CsvSeparator | undefined,
): ToolOutput {
  if (!('csv' in output)) return output;
  const next: Fields = { ...output, separator };
  if (separator === undefined) delete next['separator'];
  return next as ToolOutput;
}

/** Fills a Data result with what a sample file suggests, in the sample's format. */
export function withSample(output: ToolOutput, sample: SampleItems): ToolOutput {
  const start = base(output);
  const path = resultPath(output);
  const keep = path === undefined || path === '' ? DEFAULT_PATHS[sample.format] : path;
  switch (sample.format) {
    case 'json':
      return dataResult(start, 'json', keep, sample.fields);
    case 'csv': {
      const extra: Fields = { header: sample.header };
      if ('csv' in output && output.separator !== undefined) extra['separator'] = output.separator;
      return dataResult(start, 'csv', keep, sample.columns, extra);
    }
    case 'keyValue':
      return dataResult(start, 'keyValue', keep, sample.keys);
  }
}

/** How many values a sample suggests. */
export function sampleCount(sample: SampleItems): number {
  switch (sample.format) {
    case 'json':
      return sample.fields.length;
    case 'csv':
      return sample.columns.length;
    case 'keyValue':
      return sample.keys.length;
  }
}

/** A new result at the end, named after its kind with a number no other result has. */
export function newResult(
  outputs: readonly ToolOutput[],
  kind: (typeof RESULT_KINDS)[number],
): ToolOutput {
  const name = uniqueName(
    `${kind}${String(outputs.length + 1)}`,
    outputs.map((output) => output.name),
  );
  if (kind === 'data') return dataResult({ name }, 'json', DEFAULT_PATHS.json, []);
  return kind === 'folder' ? { name, path: 'out', pick: 'folder' } : { name, path: '' };
}

/** A copy placed right after the result, with a name of its own. */
export function duplicatedResult(outputs: readonly ToolOutput[], index: number): ToolOutput[] {
  const output = outputs[index];
  if (output === undefined) return [...outputs];
  const copy = {
    ...output,
    name: uniqueName(
      output.name,
      outputs.map((item) => item.name),
    ),
  };
  return [...outputs.slice(0, index + 1), copy, ...outputs.slice(index + 1)];
}
