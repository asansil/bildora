import { toolManifestSchema } from '@bildora/protocol';
import { describe, expect, it } from 'vitest';
import {
  draftDiffers,
  draftFromManifest,
  manifestPath,
  withParameterRenamed,
  withPermission,
  withText,
} from './form-draft.js';

const bare = toolManifestSchema.parse({
  schemaVersion: 1,
  id: 'resize',
  name: 'Resize Images',
  version: '1.0.0',
  level: 0,
  interpreter: 'python',
  run: { program: 'C:\\Tools\\images\\resize.py' },
});

const withForm = toolManifestSchema.parse({
  schemaVersion: 1,
  id: 'resize',
  name: 'Resize Images',
  version: '1.2.0',
  level: 1,
  category: 'Images',
  run: { program: 'C:\\Tools\\images\\resize.py' },
  parameters: [{ name: 'width', label: 'Width', type: 'integer', flag: '--width' }],
  outputs: [{ name: 'report', json: 'report.json', fields: [{ name: 'done', type: 'integer' }] }],
});

describe('draftFromManifest', () => {
  it('gives a tool without a form one with no parameters, keeping what its file says', () => {
    expect(draftFromManifest(bare)).toEqual({
      ...bare,
      level: 1,
      parameters: [],
      outputs: [],
    });
  });

  it('starts from the form a tool already has', () => {
    expect(draftFromManifest(withForm)).toEqual(withForm);
  });
});

describe('withText', () => {
  const draft = draftFromManifest(withForm);

  it('sets a text', () => {
    expect(withText(draft, 'description', 'Makes images smaller')).toMatchObject({
      description: 'Makes images smaller',
    });
  });

  it('leaves a text out when the field is empty', () => {
    expect(withText(draft, 'category', '')).not.toHaveProperty('category');
  });
});

describe('draftDiffers', () => {
  const draft = draftFromManifest(withForm);

  it('tells a change apart', () => {
    expect(draftDiffers(withText(draft, 'category', 'Photos'), draft)).toBe(true);
  });

  it('sees no change once a text is back as it was, whatever order the keys took', () => {
    const back = withText(withText(draft, 'category', ''), 'category', 'Images');
    expect(Object.keys(back)).not.toEqual(Object.keys(draft));
    expect(draftDiffers(back, draft)).toBe(false);
  });
});

describe('manifestPath', () => {
  it('puts the file next to the program, with the separator the path uses', () => {
    expect(manifestPath('C:\\Tools\\images\\resize.py')).toBe('C:\\Tools\\images\\tool.yaml');
    expect(manifestPath('/home/ana/tools/resize.py')).toBe('/home/ana/tools/tool.yaml');
    expect(manifestPath('{{paths.tools}}\\resize.py')).toBe('{{paths.tools}}\\tool.yaml');
  });

  it('names the file alone for a program with no folder', () => {
    expect(manifestPath('resize.py')).toBe('tool.yaml');
  });
});

describe('withParameterRenamed', () => {
  const manifest = toolManifestSchema.parse({
    schemaVersion: 1,
    id: 'resize',
    name: 'Resize',
    version: '1.0.0',
    level: 1,
    run: { program: 'resize.py' },
    parameters: [
      { name: 'input', label: 'Images', type: 'path', pick: 'folder' },
      { name: 'inputs', label: 'More', type: 'string' },
      { name: 'answer', label: 'Answer', type: 'string', stdin: true },
    ],
    stdin: [{ expect: 'Sure?', send: '{{params.answer}} {{params.input}}' }],
    outputs: [
      { name: 'same', param: 'input' },
      {
        name: 'sizes',
        csv: '{{params.input}}/{{params.inputs}}.csv',
        columns: [{ name: 'a', type: 'string' }],
      },
      { name: 'thumbs', path: '{{params.input}}/thumbs', pick: 'folder' },
    ],
  });
  if (manifest.level !== 1) throw new Error('expected a level 1 manifest');

  it('follows the new name in answers, result paths and results that hand on the value', () => {
    const renamed = withParameterRenamed(manifest, 'input', 'folder');
    expect(renamed.stdin?.[0]?.send).toBe('{{params.answer}} {{params.folder}}');
    expect(renamed.outputs).toMatchObject([
      { param: 'folder' },
      { csv: '{{params.folder}}/{{params.inputs}}.csv' },
      { path: '{{params.folder}}/thumbs' },
    ]);
    expect(
      toolManifestSchema.safeParse({
        ...renamed,
        parameters: renamed.parameters.map((p) =>
          p.name === 'input' ? { ...p, name: 'folder' } : p,
        ),
      }).success,
    ).toBe(true);
  });
});

describe('withPermission', () => {
  it('adds and takes back permissions, in the order of the fixed list', () => {
    const added = withPermission(['network'], 'filesystem.read', true);
    expect(added).toEqual(['filesystem.read', 'network']);
    expect(withPermission(added, 'network', false)).toEqual(['filesystem.read']);
    expect(withPermission(added, 'network', true)).toEqual(added);
    expect(withPermission([], 'hardware', false)).toEqual([]);
  });
});
