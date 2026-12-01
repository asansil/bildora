import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  editedManifestText,
  manifestFileBeside,
  openManifestFile,
  readFormFile,
  saveManifestFile,
} from './manifest-file.js';
import { parseManifest } from './parse-manifest.js';

const COMMENTED = `# Resizes the photos of a folder.
schemaVersion: 1
id: resize
name: Resize # shown in the side panel
version: 1.0.0
level: 1
run: { program: resize.py }
parameters:
  # Where the photos are.
  - name: input
    type: path
    label: Photos
    pick: folder
    required: false
    flag: --input
  # How wide they end up.
  - name: width
    type: integer
    label: Width
    default: 800
    flag: --width
`;

describe('editedManifestText', () => {
  it('keeps comments, layout and written defaults when nothing changes', () => {
    const manifest = parseManifest(COMMENTED);
    expect(editedManifestText(COMMENTED, manifest)).toBe(COMMENTED);
  });

  it('changes values in place and keeps the comments of the keys around them', () => {
    const manifest = parseManifest(COMMENTED);
    const next = { ...manifest, name: 'Resize photos', description: 'Makes photos smaller.' };
    const text = editedManifestText(COMMENTED, next);
    expect(text).toContain(
      '# Resizes the photos of a folder.\nschemaVersion: 1\nid: resize\n' +
        'name: Resize photos # shown in the side panel\nversion: 1.0.0\nlevel: 1\n' +
        'description: Makes photos smaller.\nrun: { program: resize.py }\n',
    );
    expect(parseManifest(text)).toEqual({ ...manifest, ...next });
  });

  it('moves a parameter with its comment and keeps it on a renamed one', () => {
    const manifest = parseManifest(COMMENTED);
    if (manifest.level !== 1) throw new Error('level 1 expected');
    const [input, width] = manifest.parameters;
    if (input === undefined || width === undefined) throw new Error('two parameters expected');
    const moved = { ...manifest, parameters: [width, input] };
    const text = editedManifestText(COMMENTED, moved);
    expect(text.indexOf('# How wide')).toBeLessThan(text.indexOf('# Where the photos'));
    expect(parseManifest(text)).toEqual(moved);

    const renamed = { ...manifest, parameters: [{ ...input, name: 'folder' }, width] };
    const renamedText = editedManifestText(COMMENTED, renamed);
    expect(renamedText).toContain('# Where the photos are.\n  - name: folder');
    expect(parseManifest(renamedText)).toEqual(renamed);
  });

  it('drops a key the form no longer has, and a written default that changed', () => {
    const manifest = parseManifest(COMMENTED);
    if (manifest.level !== 1) throw new Error('level 1 expected');
    const [input, width] = manifest.parameters;
    if (input === undefined || width === undefined) throw new Error('two parameters expected');
    const noDefault = { ...width } as Record<string, unknown>;
    delete noDefault['default'];
    const next = { ...manifest, parameters: [{ ...input, required: true }, noDefault] };
    const text = editedManifestText(COMMENTED, next);
    expect(text).not.toContain('default: 800');
    expect(text).toContain('required: true');
    expect(parseManifest(text)).toEqual(next);
  });

  it('writes a quoted text that became a number without its quotes', () => {
    const quoted = COMMENTED.replace('default: 800', 'default: "800"').replace(
      'type: integer',
      'type: string',
    );
    const manifest = parseManifest(quoted);
    if (manifest.level !== 1) throw new Error('level 1 expected');
    const parameters = manifest.parameters.map((parameter) =>
      parameter.name === 'width'
        ? { name: 'width', type: 'integer' as const, label: 'Width', default: 800, flag: '--width' }
        : parameter,
    );
    const text = editedManifestText(quoted, { ...manifest, parameters });
    expect(text).toContain('default: 800\n');
    expect(parseManifest(text)).toEqual(parseManifest(COMMENTED));
  });

  it('writes the file anew when its text is not a mapping', () => {
    const manifest = parseManifest(COMMENTED);
    expect(parseManifest(editedManifestText('- just a list', manifest))).toEqual(manifest);
  });
});

describe('manifestFileBeside', () => {
  it('puts the file in the program folder, through path variables', () => {
    const tools = join(tmpdir(), 'tools');
    expect(manifestFileBeside(join(tools, 'resize.py'), new Map())).toBe(join(tools, 'tool.yaml'));
    expect(manifestFileBeside('{{paths.tools}}/resize.py', new Map([['tools', tools]]))).toBe(
      join(tools, 'tool.yaml'),
    );
  });

  it('has no place for a program found through PATH or a variable with no value', () => {
    expect(manifestFileBeside('python', new Map())).toBeUndefined();
    expect(manifestFileBeside('{{paths.tools}}/resize.py', new Map())).toBeUndefined();
  });
});

describe('saving beside the program', () => {
  let folder: string;
  let path: string;

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'bildora-manifest-file-'));
    path = join(folder, 'tool.yaml');
  });

  afterEach(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  it('writes a new file tidy', async () => {
    const manifest = parseManifest(COMMENTED);
    const result = await saveManifestFile(path, manifest);
    expect(result.saved).toBe(true);
    const text = await readFile(path, 'utf8');
    expect(text).not.toContain('#');
    expect(parseManifest(text)).toEqual(manifest);
  });

  it('edits the file it opened keeping its comments', async () => {
    await writeFile(path, COMMENTED);
    const opened = await openManifestFile(path, { id: 'resize', program: 'C:\\x\\resize.py' });
    expect(opened?.manifest.name).toBe('Resize');
    if (opened === undefined) return;
    const result = await saveManifestFile(
      path,
      { ...opened.manifest, name: 'Resize photos' },
      { opened },
    );
    expect(result.saved).toBe(true);
    expect(await readFile(path, 'utf8')).toContain('# Where the photos are.');
  });

  it('leaves alone a file it did not open, or one changed since, unless told to replace it', async () => {
    await writeFile(path, COMMENTED);
    const manifest = { ...parseManifest(COMMENTED), name: 'Other' };
    expect(await saveManifestFile(path, manifest)).toEqual({ saved: false, path });
    const opened = { path, text: COMMENTED.replace('800', '640') };
    expect(await saveManifestFile(path, manifest, { opened })).toEqual({ saved: false, path });
    expect(await readFile(path, 'utf8')).toBe(COMMENTED);
    expect((await saveManifestFile(path, manifest, { replace: true })).saved).toBe(true);
    expect(parseManifest(await readFile(path, 'utf8')).name).toBe('Other');
  });

  it('refuses to write a manifest that would not read back', async () => {
    await expect(saveManifestFile(path, { schemaVersion: 1, id: 'x' })).rejects.toThrow();
  });

  it('says why a file cannot be opened as the form of a tool', async () => {
    const expected = { id: 'resize', program: 'C:\\x\\resize.py' };
    expect(await readFormFile(path, expected)).toEqual({ refused: 'missing' });
    await writeFile(path, 'schemaVersion: 1\nid: resize\n');
    expect(await readFormFile(path, expected)).toMatchObject({ refused: 'unreadable' });
    await writeFile(path, COMMENTED);
    expect(await readFormFile(path, { ...expected, id: 'crop' })).toEqual({
      refused: 'other-tool',
      detail: 'resize',
    });
    expect(await readFormFile(path, { ...expected, program: 'crop.py' })).toEqual({
      refused: 'other-program',
      detail: 'resize.py',
    });
    await writeFile(
      path,
      'schemaVersion: 1\nid: resize\nname: Resize\nversion: 1.0.0\nlevel: 0\nrun: { program: resize.py }\n',
    );
    expect(await readFormFile(path, expected)).toEqual({ refused: 'level-0' });
  });

  it('does not open a file for another tool or another program', async () => {
    await writeFile(path, COMMENTED);
    expect(await openManifestFile(path, { id: 'other', program: 'resize.py' })).toBeUndefined();
    expect(await openManifestFile(path, { id: 'resize', program: 'crop.py' })).toBeUndefined();
    expect(
      await openManifestFile(join(folder, 'missing.yaml'), { id: 'resize', program: 'resize.py' }),
    ).toBeUndefined();
  });
});
