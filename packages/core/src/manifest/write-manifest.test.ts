import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseManifest } from './parse-manifest.js';
import { manifestBesideProgram, manifestText } from './write-manifest.js';

const examples = resolve(import.meta.dirname, '../../../../examples');

describe('manifestText', () => {
  it.each(['level-1-file-report', 'level-1-menu-cli', 'level-1-file-check'])(
    'reads back as the same manifest: %s',
    async (folder) => {
      const manifest = parseManifest(
        await readFile(resolve(examples, folder, 'tool.yaml'), 'utf8'),
      );
      expect(parseManifest(manifestText(manifest))).toEqual(manifest);
    },
  );

  it('leaves out what the schema fills in, and keeps the order a person reads', () => {
    const manifest = parseManifest(`
schemaVersion: 1
level: 1
name: Resize
id: resize
version: 1.0.0
run: { program: resize.py }
outputs:
  - name: sizes
    csv: sizes.csv
    columns: [{ name: width, type: integer }]
parameters:
  - { name: input, type: path, label: Images, pick: folder, flag: --input }
`);
    expect(manifestText(manifest)).toBe(`schemaVersion: 1
id: resize
name: Resize
version: 1.0.0
level: 1
run:
  program: resize.py
parameters:
  - name: input
    type: path
    label: Images
    pick: folder
    flag: --input
outputs:
  - name: sizes
    csv: sizes.csv
    columns:
      - name: width
        type: integer
`);
  });

  it('keeps keys it does not know after the ones it does', () => {
    expect(manifestText({ zeta: 1, name: 'A', schemaVersion: 1 })).toBe(
      'schemaVersion: 1\nname: A\nzeta: 1\n',
    );
  });
});

describe('manifestBesideProgram', () => {
  it('names the program by its file name, as the file beside it reads it', () => {
    const manifest = { name: 'A', run: { program: 'C:\\Tools\\images\\resize.py', args: [] } };
    expect(manifestBesideProgram(manifest).run).toEqual({ program: 'resize.py', args: [] });
    expect(manifestBesideProgram({ run: { program: 'git' } }).run).toEqual({ program: 'git' });
  });
});
