import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { toolManifestSchema } from '@bildora/protocol';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseManifest } from '../manifest/parse-manifest.js';
import type { RegisteredTool } from '../registry/tool-registry.js';
import type { RecordedToolRun } from '../runner/recorded-run.js';
import {
  JSON_OUTPUT_BYTE_LIMIT,
  OutputError,
  readToolOutputs,
  secretOutputFields,
} from './tool-outputs.js';

const SAMPLE = fileURLToPath(new URL('../../../../examples/level-1-file-check/', import.meta.url));

/** A finished run with these values, as history records them, and what its console kept. */
function runWith(values: Readonly<Record<string, string>>, console?: string): RecordedToolRun {
  return {
    runId: 'run',
    parameters: Object.entries(values).map(([name, value]) => ({ name, label: name, value })),
    result: Promise.resolve({ status: 'completed', exitCode: 0, durationMs: 1 }),
    ...(console === undefined ? {} : { console: Promise.resolve(console) }),
    cancel: () => undefined,
    write: () => undefined,
    resize: () => undefined,
  };
}

describe('folder, CSV, key=value and console outputs', () => {
  let folder: string;
  let tool: RegisteredTool;

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'bildora-outputs-'));
    const manifest = toolManifestSchema.parse({
      schemaVersion: 1,
      id: 'acme.report',
      name: 'Report',
      version: '1.0.0',
      level: 1,
      run: { program: join(folder, 'report.py') },
      parameters: [{ name: 'out', type: 'path', label: 'Out', pick: 'folder', flag: '--out' }],
      outputs: [
        { name: 'results', path: '{{params.out}}', pick: 'folder' },
        {
          name: 'rows',
          csv: '{{params.out}}/rows.csv',
          columns: [
            { name: 'file', type: 'path', heading: 'File name' },
            { name: 'size', type: 'integer' },
          ],
        },
        {
          name: 'build',
          keyValue: 'build.properties',
          keys: [{ name: 'version', type: 'string' }],
        },
        { name: 'stats', console: [{ name: 'total', type: 'integer', after: 'Total:' }] },
      ],
    });
    tool = { scope: { kind: 'global' }, directory: folder, manifest };
  });

  afterEach(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  async function writeAll(rows = 'File name;size\na.txt;1\nb.txt;2\n'): Promise<string> {
    const out = join(folder, 'out');
    await mkdir(out, { recursive: true });
    await writeFile(join(out, 'rows.csv'), rows);
    await writeFile(join(folder, 'build.properties'), 'version=2.1.0\n');
    return out;
  }

  it('reads each, by the paths it ran with, and from its console', async () => {
    const out = await writeAll();
    const outputs = await readToolOutputs(tool, runWith({ out }, 'Total: 2\n'), new Map());

    expect(outputs.get('results')).toEqual({ value: out });
    const rows = outputs.get('rows');
    expect(rows?.value).toBe(join(out, 'rows.csv'));
    expect(Object.fromEntries(rows?.fields ?? [])).toEqual({
      file: ['a.txt', 'b.txt'],
      size: ['1', '2'],
    });
    expect(rows?.rows?.map((row) => Object.fromEntries(row))).toEqual([
      { file: 'a.txt', size: 1 },
      { file: 'b.txt', size: 2 },
    ]);
    expect(outputs.get('build')).toEqual({
      value: join(folder, 'build.properties'),
      fields: new Map([['version', '2.1.0']]),
    });
    expect(outputs.get('stats')).toEqual({ value: '', fields: new Map([['total', 2]]) });
  });

  it('fails with the output named when a file does not hold what it declares', async () => {
    const out = await writeAll('File name;size\na.txt;big\n');
    await expect(readToolOutputs(tool, runWith({ out }, 'Total: 2'), new Map())).rejects.toThrow(
      new OutputError('Output "rows": Column "size" in row 2 must be a whole number, not "big"'),
    );
  });

  it('fails when a file is missing, or the console lacks a value', async () => {
    const out = await writeAll();
    await rm(join(out, 'rows.csv'));
    await expect(readToolOutputs(tool, runWith({ out }, 'Total: 2'), new Map())).rejects.toThrow(
      'The tool did not write output "rows"',
    );
    await writeAll();
    await expect(readToolOutputs(tool, runWith({ out }, 'Done'), new Map())).rejects.toThrow(
      new OutputError('Output "stats": The tool did not print "Total:"'),
    );
    await expect(readToolOutputs(tool, runWith({ out }), new Map())).rejects.toThrow(
      "needs the tool's console",
    );
  });
});

describe('JSON outputs', () => {
  let folder: string;
  let tool: RegisteredTool;

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'bildora-outputs-'));
    const manifest = parseManifest(await readFile(join(SAMPLE, 'tool.yaml'), 'utf8'));
    tool = {
      scope: { kind: 'global' },
      directory: SAMPLE,
      manifest: { ...manifest, run: { ...manifest.run, program: join(SAMPLE, 'check.mjs') } },
    };
  });

  afterEach(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  it('reads what the sample tool returns, field by field and by type', async () => {
    const file = join(folder, 'notes.txt');
    await writeFile(file, `short\n${'x'.repeat(30)}\nfine line\n`);
    const out = join(folder, 'out');
    const ran = spawnSync(
      process.execPath,
      [join(SAMPLE, 'check.mjs'), '--file', file, '--out', out, '--max-length', '20'],
      { encoding: 'utf8' },
    );
    expect(ran.status).toBe(0);

    const outputs = await readToolOutputs(tool, runWith({ file, out }), new Map());
    const summary = outputs.get('summary');
    expect(summary?.value).toBe(join(out, 'summary.json'));
    expect(Object.fromEntries(summary?.fields ?? [])).toEqual({
      lines: 3,
      words: 4,
      empty: false,
      longest: 30,
      tooLong: ['2'],
      name: 'notes.txt',
    });
    expect(secretOutputFields(tool)).toEqual(new Set());
  });

  it('refuses a file larger than its limit, before reading it', async () => {
    const out = join(folder, 'out');
    await mkdir(out, { recursive: true });
    await writeFile(join(out, 'summary.json'), ' '.repeat(JSON_OUTPUT_BYTE_LIMIT + 1));
    await expect(readToolOutputs(tool, runWith({ out }), new Map())).rejects.toThrow(
      new OutputError('Output "summary" is larger than 1 MiB'),
    );
  });

  it('refuses a field missing, or of another type, and a list that is not of texts', async () => {
    const out = join(folder, 'out');
    const write = async (summary: object) => {
      await mkdir(out, { recursive: true });
      await writeFile(join(out, 'summary.json'), JSON.stringify(summary));
    };
    const base = { lines: 1, words: 1, empty: false, longest: 1, tooLong: [], name: 'a' };
    await write({ ...base, lines: undefined });
    await expect(readToolOutputs(tool, runWith({ out }), new Map())).rejects.toThrow(
      'Output "summary" has no field "lines"',
    );
    await write({ ...base, lines: 1.5 });
    await expect(readToolOutputs(tool, runWith({ out }), new Map())).rejects.toThrow(
      'Field "lines" of output "summary" must be a whole number',
    );
    await write({ ...base, tooLong: [1, 2] });
    await expect(readToolOutputs(tool, runWith({ out }), new Map())).rejects.toThrow(
      'Field "tooLong" of output "summary" must be a list of texts',
    );
    await write([base]);
    await expect(readToolOutputs(tool, runWith({ out }), new Map())).rejects.toThrow(
      'Output "summary" must hold one JSON object',
    );
  });
});
