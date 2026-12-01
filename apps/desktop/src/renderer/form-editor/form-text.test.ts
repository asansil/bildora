import { toolManifestSchema } from '@bildora/protocol';
import { describe, expect, it } from 'vitest';
import {
  offeredText,
  reachesText,
  resultKindText,
  resultWhereText,
  typeText,
} from './form-text.js';

const manifest = toolManifestSchema.parse({
  schemaVersion: 1,
  id: 'resize',
  name: 'Resize Images',
  version: '1.0.0',
  level: 1,
  run: { program: 'resize.py' },
  parameters: [
    { name: 'input', label: 'Images', type: 'path', pick: 'folder', flag: '--input' },
    { name: 'width', label: 'Width', type: 'integer' },
    { name: 'key', label: 'License key', type: 'string', secret: true, env: 'RESIZE_KEY' },
    { name: 'format', label: 'Format', type: 'choice', choices: ['jpg'], offer: false },
    { name: 'overwrite', label: 'Overwrite', type: 'string', stdin: true },
  ],
  stdin: [{ expect: 'Overwrite?', send: '{{params.overwrite}}' }],
  outputs: [
    { name: 'thumbs', path: 'thumbs', pick: 'folder' },
    { name: 'log', path: 'run.log' },
    { name: 'sizes', csv: 'sizes.csv', columns: [{ name: 'file', type: 'string' }] },
    {
      name: 'printed',
      console: [
        { name: 'resized', type: 'integer', after: 'Resized:' },
        { name: 'skipped', type: 'integer', after: 'Skipped:' },
      ],
    },
  ],
});
if (manifest.level !== 1) throw new Error('A level 1 sample was expected');
function pick<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error(`The sample has no item ${String(index)}`);
  return item;
}
const input = pick(manifest.parameters, 0);
const width = pick(manifest.parameters, 1);
const key = pick(manifest.parameters, 2);
const format = pick(manifest.parameters, 3);
const overwrite = pick(manifest.parameters, 4);
const thumbs = pick(manifest.outputs, 0);
const log = pick(manifest.outputs, 1);
const sizes = pick(manifest.outputs, 2);
const printed = pick(manifest.outputs, 3);

describe('parameter rows', () => {
  it('names File and Folder, though both are paths in the file', () => {
    expect(typeText(input)).toBe('Folder');
    expect(typeText(width)).toBe('Whole number');
  });

  it('says how each value reaches the program', () => {
    expect(reachesText(input)).toBe('--input');
    expect(reachesText(width)).toBe('by position');
    expect(reachesText(key)).toBe('variable RESIZE_KEY');
    expect(reachesText(overwrite)).toBe('console answers');
  });

  it('marks the values later blocks cannot read', () => {
    expect(offeredText(input)).toBeUndefined();
    expect(offeredText(key)).toBe('secret, never shared');
    expect(offeredText(format)).toBe('not offered');
  });
});

describe('result rows', () => {
  it('tags each result with what it is', () => {
    expect(resultKindText(thumbs)).toBe('Folder');
    expect(resultKindText(log)).toBe('File');
    expect(resultKindText(sizes)).toBe('Data · CSV');
    expect(resultKindText(printed)).toBe('Data · Console text');
  });

  it('says where it comes from, and how many values data holds', () => {
    expect(resultWhereText(log)).toBe('run.log');
    expect(resultWhereText(sizes)).toBe('1 value · sizes.csv');
    expect(resultWhereText(printed)).toBe('2 values · printed in its console');
  });
});
