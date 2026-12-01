import { toolManifestSchema } from '@bildora/protocol';
import type { ToolParameter } from '@bildora/protocol';
import { describe, expect, it } from 'vitest';
import {
  duplicated,
  extensionsFromText,
  listFromText,
  moved,
  newParameter,
  reachOf,
  removed,
  shownType,
  suggestedFlag,
  suggestedVariable,
  uniqueName,
  withOffer,
  withReach,
  withSecret,
  withType,
} from './parameter-draft.js';

/** Parameters as the schema reads them, so the defaults it fills in are there. */
function parameters(...items: unknown[]): ToolParameter[] {
  const manifest = toolManifestSchema.parse({
    schemaVersion: 1,
    id: 'resize',
    name: 'Resize',
    version: '1.0.0',
    level: 1,
    run: { program: 'resize.py' },
    parameters: items,
  });
  if (manifest.level !== 1) throw new Error('expected a level 1 manifest');
  return [...manifest.parameters];
}

/** Whether the schema still accepts a list of parameters. */
function valid(items: readonly ToolParameter[]): boolean {
  return toolManifestSchema.safeParse({
    schemaVersion: 1,
    id: 'resize',
    name: 'Resize',
    version: '1.0.0',
    level: 1,
    run: { program: 'resize.py' },
    parameters: items,
  }).success;
}

const [width, input, format, verbose, key] = parameters(
  { name: 'width', label: 'Width', type: 'integer', default: 800, flag: '--width' },
  { name: 'input', label: 'Images', type: 'path', extensions: ['jpg'], required: true },
  { name: 'format', label: 'Format', type: 'choice', choices: ['jpg', 'png'], default: 'png' },
  { name: 'verbose', label: 'Verbose', type: 'boolean', flag: '-v', offer: false },
  { name: 'key', label: 'Key', type: 'string', secret: true, env: 'KEY' },
) as [ToolParameter, ToolParameter, ToolParameter, ToolParameter, ToolParameter];

describe('shownType and reachOf', () => {
  it('tells File from Folder and names how the value reaches the program', () => {
    expect(shownType(input)).toBe('file');
    expect(shownType(withType(input, 'folder'))).toBe('folder');
    expect([width, input, key].map(reachOf)).toEqual(['flag', 'position', 'env']);
    expect(reachOf(withReach(input, 'stdin'))).toBe('stdin');
  });
});

describe('withType', () => {
  it('keeps the common keys and a default the new type can read', () => {
    const text = withType(width, 'string');
    expect(text).toEqual({
      name: 'width',
      label: 'Width',
      type: 'string',
      required: false,
      stdin: false,
      secret: false,
      flag: '--width',
      default: '800',
    });
    expect(withType(text, 'number')).toMatchObject({ type: 'number', default: 800 });
    expect(withType(withField('8.5'), 'integer')).not.toHaveProperty('default');
    expect(withType(withField('8.5'), 'number')).toMatchObject({ default: 8.5 });
  });

  it('writes a folder as a path with pick, and drops extensions a folder cannot have', () => {
    const folder = withType(input, 'folder');
    expect(folder).toMatchObject({ type: 'path', pick: 'folder', required: true });
    expect(folder).not.toHaveProperty('extensions');
    expect(withType(input, 'file')).toBe(input);
    expect(withType(folder, 'file')).not.toHaveProperty('pick');
    expect(valid([folder])).toBe(true);
  });

  it('gives a Yes / No a flag and takes away the variable it cannot use', () => {
    const fromVariable = withType(key, 'boolean');
    expect(fromVariable).toMatchObject({ type: 'boolean', flag: '--key', stdin: false });
    expect(fromVariable).not.toHaveProperty('env');
    expect(fromVariable).not.toHaveProperty('secret');
    expect(valid([fromVariable])).toBe(true);
    expect(withType(verbose, 'string')).toMatchObject({ flag: '-v', offer: false });
  });

  it('starts a choice from the default, the only value it knows', () => {
    expect(withType(width, 'choice')).toMatchObject({ choices: ['800'], default: '800' });
    expect(withType(input, 'choice')).toMatchObject({ choices: [] });
    expect(withType(format, 'string')).toMatchObject({ default: 'png' });
  });
});

function withField(text: string): ToolParameter {
  return { ...withType(width, 'string'), default: text } as ToolParameter;
}

describe('withReach', () => {
  it('suggests a flag or a variable from the name, and keeps one already typed', () => {
    expect(withReach(input, 'flag')).toMatchObject({ flag: '--input', stdin: false });
    expect(withReach(input, 'env')).toMatchObject({ env: 'INPUT' });
    expect(withReach(width, 'position')).not.toHaveProperty('flag');
    const stdin = withReach(width, 'stdin');
    expect(stdin).toMatchObject({ stdin: true });
    expect(stdin).not.toHaveProperty('flag');
    expect(withReach({ ...input, flag: '' }, 'flag')).toMatchObject({ flag: '' });
  });

  it('leaves a Yes / No as a flag', () => {
    expect(withReach(verbose, 'env')).toBe(verbose);
  });

  it('makes names fit a flag or a variable', () => {
    expect(suggestedFlag('maxWidth')).toBe('--max-width');
    expect(suggestedFlag('keep_exif')).toBe('--keep-exif');
    expect(suggestedVariable('maxWidth')).toBe('MAX_WIDTH');
    expect(suggestedVariable('a-b')).toBe('A_B');
  });
});

describe('withSecret and withOffer', () => {
  it('drops the default and the offer of a secret', () => {
    const offered = { ...withType(width, 'string'), offer: true } as ToolParameter;
    const secret = withSecret(offered, true);
    expect(secret).toMatchObject({ secret: true });
    expect(secret).not.toHaveProperty('default');
    expect(secret).not.toHaveProperty('offer');
    expect(withSecret(width, true)).toBe(width);
  });

  it('writes only offer: false', () => {
    expect(withOffer(width, false)).toMatchObject({ offer: false });
    expect(withOffer(verbose, true)).not.toHaveProperty('offer');
  });
});

describe('lists', () => {
  it('splits typed lists and takes the dot off extensions', () => {
    expect(listFromText(' jpg, ,png ,')).toEqual(['jpg', 'png']);
    expect(extensionsFromText('.jpg, png')).toEqual(['jpg', 'png']);
  });

  it('finds a free name', () => {
    expect(uniqueName('width', ['input'])).toBe('width');
    expect(uniqueName('width', ['width', 'width2'])).toBe('width3');
    expect(uniqueName('parameter2', ['parameter2'])).toBe('parameter3');
  });

  it('adds a new Text parameter the schema accepts', () => {
    const added = newParameter([width, input], (number) => `Parameter ${String(number)}`);
    expect(added).toMatchObject({ name: 'parameter3', label: 'Parameter 3', type: 'string' });
    expect(valid([width, input, added])).toBe(true);
  });

  it('duplicates right after the original, moves and deletes', () => {
    const list = duplicated([width, input], 0, (label) => `${label} copy`);
    expect(list.map((item) => item.name)).toEqual(['width', 'width2', 'input']);
    expect(list[1]?.label).toBe('Width copy');
    expect(moved(list, 2, -1).map((item) => item.name)).toEqual(['width', 'input', 'width2']);
    expect(moved(list, 0, -1)).toEqual(list);
    expect(removed(list, 1).map((item) => item.name)).toEqual(['width', 'input']);
  });
});
