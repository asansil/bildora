import { toolManifestSchema } from '@bildora/protocol';
import type { ToolOutput } from '@bildora/protocol';
import { describe, expect, it } from 'vitest';
import {
  dataFormat,
  duplicatedResult,
  newItem,
  newResult,
  resultItems,
  resultKind,
  resultPath,
  withCsvHeader,
  withCsvSeparator,
  withDataFormat,
  withItemField,
  withItems,
  withResultKind,
  withResultPath,
  withResultText,
  withSample,
} from './result-draft.js';

/** Parses results as a manifest would, so each one is checked against the schema. */
function valid(outputs: readonly ToolOutput[]): ToolOutput[] {
  const manifest = toolManifestSchema.parse({
    schemaVersion: 1,
    id: 'resize',
    name: 'Resize',
    version: '1.0.0',
    level: 1,
    run: { program: 'C:\\Tools\\resize.py' },
    parameters: [{ name: 'input', label: 'Input', type: 'path', pick: 'folder' }],
    outputs,
  });
  return manifest.level === 1 ? manifest.outputs : [];
}

const [report, sizes, thumbs, printed, input] = valid([
  {
    name: 'report',
    description: 'What the run did',
    json: 'report.json',
    fields: [
      { name: 'files', type: 'list' },
      { name: 'note', type: 'string', secret: true },
    ],
  },
  {
    name: 'sizes',
    csv: '{{params.input}}\\sizes.csv',
    columns: [{ name: 'fileName', type: 'string', heading: 'File name' }],
  },
  { name: 'thumbs', path: '{{params.input}}\\thumbs', pick: 'folder' },
  { name: 'printed', console: [{ name: 'resized', type: 'integer', after: 'Resized:' }] },
  { name: 'input', param: 'input' },
] as ToolOutput[]) as [ToolOutput, ToolOutput, ToolOutput, ToolOutput, ToolOutput];

describe('what a result is', () => {
  it('tells kinds, formats, paths and values apart', () => {
    expect([report, sizes, thumbs, printed, input].map(resultKind)).toEqual([
      'data',
      'data',
      'folder',
      'data',
      'setting',
    ]);
    expect(valid([{ name: 'pdf', path: 'out.pdf' }]).map(resultKind)).toEqual(['file']);
    expect([report, sizes, thumbs, printed].map(dataFormat)).toEqual([
      'json',
      'csv',
      undefined,
      'console',
    ]);
    expect([report, thumbs, printed, input].map(resultPath)).toEqual([
      'report.json',
      '{{params.input}}\\thumbs',
      undefined,
      undefined,
    ]);
    expect(resultItems(sizes)).toEqual([
      { name: 'fileName', type: 'string', heading: 'File name' },
    ]);
    expect(resultItems(thumbs)).toEqual([]);
  });
});

describe('withResultKind', () => {
  it('keeps name, description and path between File and Folder', () => {
    const file = withResultKind(thumbs, 'file');
    expect(file).toEqual({ name: 'thumbs', path: '{{params.input}}\\thumbs' });
    expect(withResultKind(file, 'folder')).toEqual(thumbs);
  });

  it('makes Data read JSON from the same path, with a first field', () => {
    const data = withResultKind(thumbs, 'data');
    expect(valid([data])).toEqual([
      {
        name: 'thumbs',
        json: '{{params.input}}\\thumbs',
        fields: [{ name: 'count', type: 'integer', secret: false }],
      },
    ]);
    expect(withResultKind(withResultKind(input, 'file'), 'data')).toMatchObject({
      json: 'result.json',
    });
    expect(withResultKind(report, 'file')).toEqual({
      name: 'report',
      description: 'What the run did',
      path: 'report.json',
    });
  });
});

describe('withDataFormat', () => {
  it('keeps the values, turning lists into text and dropping what the format cannot hold', () => {
    const csv = withDataFormat(report, 'csv');
    expect(valid([csv])).toEqual([
      {
        name: 'report',
        description: 'What the run did',
        csv: 'report.json',
        header: true,
        columns: [
          { name: 'files', type: 'string' },
          { name: 'note', type: 'string' },
        ],
      },
    ]);
  });

  it('moves a default path along, and gives console values the text before them', () => {
    const data = newResult([], 'data');
    expect(withDataFormat(data, 'keyValue')).toMatchObject({ keyValue: 'result.ini' });
    const console = withDataFormat(sizes, 'console');
    expect(valid([console])).toEqual([
      { name: 'sizes', console: [{ name: 'fileName', type: 'string', after: 'fileName:' }] },
    ]);
    expect(withDataFormat(console, 'json')).toMatchObject({ json: 'result.json' });
    expect(withDataFormat(thumbs, 'csv')).toBe(thumbs);
  });
});

describe('editing a result', () => {
  it('sets its path, name and description', () => {
    expect(withResultPath(sizes, 'out.csv')).toMatchObject({ csv: 'out.csv' });
    expect(withResultPath(thumbs, 'out')).toMatchObject({ path: 'out', pick: 'folder' });
    expect(withResultPath(printed, 'x')).toBe(printed);
    expect(withResultText(report, 'name', 'summary').name).toBe('summary');
    expect(withResultText(report, 'description', '')).not.toHaveProperty('description');
  });

  it('edits values, dropping a secret from anything but text and keeping keys of the format', () => {
    const item = withItemField({ name: 'note', type: 'string', secret: true }, 'type', 'integer');
    expect(item).toEqual({ name: 'note', type: 'integer' });
    expect(withItemField(item, 'description', '')).toEqual(item);
    expect(withItemField(item, 'name', '')).toEqual({ name: '', type: 'integer' });
    const next = withItems(sizes, [...resultItems(sizes), newItem(sizes)]);
    expect(valid([next])[0]).toMatchObject({
      columns: [
        { name: 'fileName', heading: 'File name' },
        { name: 'column2', type: 'string' },
      ],
    });
    expect(newItem(printed)).toEqual({ name: 'value2', type: 'string', after: 'value2:' });
  });

  it('drops headings without a header, and sets or finds the separator', () => {
    const plain = withCsvHeader(sizes, false);
    expect(valid([plain])[0]).toMatchObject({ header: false, columns: [{ name: 'fileName' }] });
    expect(resultItems(plain)[0]).not.toHaveProperty('heading');
    const semicolon = withCsvSeparator(sizes, ';');
    expect(semicolon).toMatchObject({ separator: ';' });
    expect(withCsvSeparator(semicolon, undefined)).not.toHaveProperty('separator');
  });
});

describe('withSample', () => {
  it('fills the values in the sample format, keeping the path and the separator', () => {
    const filled = withSample(withCsvSeparator(sizes, ';'), {
      format: 'csv',
      header: false,
      columns: [
        { name: 'column1', type: 'path' },
        { name: 'column2', type: 'integer' },
      ],
    });
    expect(valid([filled])).toEqual([
      {
        name: 'sizes',
        csv: '{{params.input}}\\sizes.csv',
        header: false,
        separator: ';',
        columns: [
          { name: 'column1', type: 'path' },
          { name: 'column2', type: 'integer' },
        ],
      },
    ]);
    expect(
      withSample(report, {
        format: 'keyValue',
        keys: [{ name: 'maxSize', type: 'number', key: 'max.size' }],
      }),
    ).toEqual({
      name: 'report',
      description: 'What the run did',
      keyValue: 'report.json',
      keys: [{ name: 'maxSize', type: 'number', key: 'max.size' }],
    });
  });
});

describe('adding and copying results', () => {
  it('names new results after their kind, and gives them what the file needs', () => {
    const outputs = valid([newResult([], 'file')].map((output) => ({ ...output, path: 'a.pdf' })));
    expect(newResult(outputs, 'folder')).toEqual({ name: 'folder2', path: 'out', pick: 'folder' });
    expect(valid([newResult(outputs, 'data')])).toEqual([
      {
        name: 'data2',
        json: 'result.json',
        fields: [{ name: 'count', type: 'integer', secret: false }],
      },
    ]);
  });

  it('places a copy after the result, with a name of its own', () => {
    expect(duplicatedResult([report, sizes], 0).map((output) => output.name)).toEqual([
      'report',
      'report2',
      'sizes',
    ]);
  });
});
