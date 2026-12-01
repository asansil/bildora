import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FormatError } from './output-formats.js';
import {
  guessedType,
  nameFromText,
  readOutputSample,
  readOutputSampleFile,
} from './output-samples.js';

describe('guessedType', () => {
  it.each([
    [['1', ' -20 '], 'integer'],
    [['1', '2.5'], 'number'],
    [['TRUE', 'false'], 'boolean'],
    [['C:\\out', '.\\a', '\\\\server\\share'], 'path'],
    [['1', ''], 'string'],
    [['1', 'a'], 'string'],
    [[], 'string'],
  ] as const)('reads %j as %s', (texts, type) => {
    expect(guessedType(texts)).toBe(type);
  });
});

describe('nameFromText', () => {
  it('keeps a valid name and joins the words of any other', () => {
    expect(nameFromText('file_name', 'column', [])).toBe('file_name');
    expect(nameFromText('File name', 'column', [])).toBe('fileName');
    expect(nameFromText('Width (px)', 'column', [])).toBe('widthPx');
    expect(nameFromText('2nd pass', 'column', [])).toBe('column2ndPass');
    expect(nameFromText(' ** ', 'column', [])).toBe('column');
  });

  it('never repeats a name already taken', () => {
    expect(nameFromText('size', 'column', ['size', 'size2'])).toBe('size3');
  });
});

describe('readOutputSample', () => {
  it('reads the fields of a JSON object, leaving out what cannot be declared', () => {
    const sample = readOutputSample(
      'json',
      '\uFEFF{"resized": 3, "seconds": 1.5, "ok": true, "folder": "C:\\\\out", "name": "a",' +
        ' "files": ["a.jpg"], "nested": {"a": 1}, "bad key": 1, "rows": [{"a": 1}]}',
    );
    expect(sample).toEqual({
      format: 'json',
      fields: [
        { name: 'resized', type: 'integer', secret: false },
        { name: 'seconds', type: 'number', secret: false },
        { name: 'ok', type: 'boolean', secret: false },
        { name: 'folder', type: 'path', secret: false },
        { name: 'name', type: 'string', secret: false },
        { name: 'files', type: 'list', secret: false },
      ],
      skipped: ['nested', 'bad key', 'rows'],
    });
  });

  it.each([
    ['not json', 'It is not valid JSON'],
    ['[1, 2]', 'It does not hold one JSON object'],
    ['{"a": null}', 'It has no values Bildora can read'],
  ])('fails on %s', (text, message) => {
    expect(() => readOutputSample('json', text)).toThrow(new FormatError(message));
  });

  it('reads CSV columns from a header, keeping headings that are not valid names', () => {
    const sample = readOutputSample(
      'csv',
      'File name;width;height;done\nC:\\a.jpg;800;600;true\nC:\\b.jpg;1024;768.5;false\n',
    );
    expect(sample).toEqual({
      format: 'csv',
      header: true,
      columns: [
        { name: 'fileName', type: 'path', heading: 'File name' },
        { name: 'width', type: 'integer' },
        { name: 'height', type: 'number' },
        { name: 'done', type: 'boolean' },
      ],
      skipped: [],
    });
  });

  it('takes a first row that holds the same kind of data as the rest as data', () => {
    const sample = readOutputSample('csv', 'a,1\nb,2\n');
    expect(sample).toEqual({
      format: 'csv',
      header: false,
      columns: [
        { name: 'column1', type: 'string' },
        { name: 'column2', type: 'integer' },
      ],
      skipped: [],
    });
  });

  it('leaves out a column with no heading, and fails on a file with no rows', () => {
    const sample = readOutputSample('csv', 'name,,name\nx,y,z\n');
    expect(sample).toMatchObject({
      columns: [
        { name: 'name', type: 'string' },
        { name: 'name2', type: 'string', heading: 'name' },
      ],
      skipped: ['column 2'],
    });
    expect(() => readOutputSample('csv', '\n\n')).toThrow(new FormatError('It has no rows'));
  });

  it('reads key=value lines, keeping keys that are not valid names', () => {
    const sample = readOutputSample(
      'keyValue',
      '# settings\nquality = 90\nmode="fast"\nmax.size=1.5\nmode=slow\n',
    );
    expect(sample).toEqual({
      format: 'keyValue',
      keys: [
        { name: 'quality', type: 'integer' },
        { name: 'mode', type: 'string' },
        { name: 'maxSize', type: 'number', key: 'max.size' },
      ],
      skipped: [],
    });
    expect(() => readOutputSample('keyValue', '# only a comment')).toThrow(
      new FormatError('It has no key=value lines'),
    );
  });
});

describe('readOutputSampleFile', () => {
  let folder: string | undefined;

  afterEach(async () => {
    if (folder !== undefined) await rm(folder, { recursive: true, force: true });
    folder = undefined;
  });

  it('reads a file from disk, and fails on one that is too large or missing', async () => {
    folder = await mkdtemp(join(tmpdir(), 'bildora-sample-'));
    const small = join(folder, 'small.json');
    const large = join(folder, 'large.json');
    await writeFile(small, '{"count": 2}');
    await writeFile(large, `{"text": "${'a'.repeat(1024 * 1024)}"}`);

    await expect(readOutputSampleFile('json', small)).resolves.toMatchObject({
      fields: [{ name: 'count', type: 'integer' }],
    });
    await expect(readOutputSampleFile('json', large)).rejects.toThrow(
      new FormatError('It is larger than 1 MiB, the most a result can hold'),
    );
    await expect(readOutputSampleFile('json', join(folder, 'none.json'))).rejects.toThrow(
      new FormatError('It cannot be read'),
    );
  });
});
