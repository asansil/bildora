import { describe, expect, it } from 'vitest';
import { toolManifestSchema } from '@bildora/protocol';
import type { ToolManifest } from '@bildora/protocol';
import { previewCommand } from './command-preview.js';

function manifest(fields: Record<string, unknown>): Extract<ToolManifest, { level: 1 }> {
  const parsed = toolManifestSchema.parse({
    schemaVersion: 1,
    id: 'resize',
    name: 'Resize',
    version: '1.0.0',
    level: 1,
    run: { program: 'resize.py' },
    ...fields,
  });
  if (parsed.level !== 1) throw new Error('level 1 expected');
  return parsed;
}

const resize = manifest({
  interpreter: 'python',
  parameters: [
    { name: 'input', type: 'path', label: 'Images folder', required: true, flag: '--input' },
    { name: 'width', type: 'integer', label: 'Width', default: 800, flag: '--width' },
    { name: 'exif', type: 'boolean', label: 'Keep details', flag: '--keep-exif' },
    { name: 'key', type: 'string', label: 'Key', secret: true, env: 'RESIZE_KEY' },
    { name: 'note', type: 'string', label: 'Note' },
  ],
});

describe('previewCommand', () => {
  it('shows where a value the run needs goes, and uses defaults for empty fields', () => {
    expect(previewCommand(resize, {})).toEqual({
      commandLine: 'python resize.py --input "<Images folder>" --width 800',
      environment: [],
    });
  });

  it('writes the values the form holds, quoted as the program reads them', () => {
    const preview = previewCommand(resize, {
      input: 'C:\\My Photos',
      width: '1024',
      exif: true,
      key: '••••',
      note: 'a "b"',
    });
    expect(preview.commandLine).toBe(
      'python resize.py --input "C:\\My Photos" --width 1024 --keep-exif "a \\"b\\""',
    );
    expect(preview.environment).toEqual([['RESIZE_KEY', '••••']]);
  });

  it('falls back to the default when a field does not fit its type', () => {
    expect(previewCommand(resize, { input: 'x', width: 'wide' }).commandLine).toBe(
      'python resize.py --input x --width 800',
    );
  });

  it('runs a batch file through cmd and PowerShell scripts with -File', () => {
    expect(
      previewCommand(manifest({ run: { program: 'go.cmd', args: ['-q'] } }), {}).commandLine,
    ).toBe('cmd.exe /d /s /e:on /v:off /c ""go.cmd" "-q""');
    expect(
      previewCommand(manifest({ interpreter: 'pwsh', run: { program: 'go.ps1' } }), {}).commandLine,
    ).toBe('pwsh -File go.ps1');
  });
});
