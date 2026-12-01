import { describe, expect, it } from 'vitest';
import { manifestProblems } from './index.js';
import type { ManifestProblem } from './index.js';

const tool = {
  schemaVersion: 1,
  id: 'acme.tool',
  name: 'Tool',
  version: '1.0.0',
  level: 1,
  run: { program: 'tool.py' },
  parameters: [{ name: 'input', type: 'path', label: 'Input', flag: '--input' }],
  outputs: [{ name: 'report', json: 'report.json', fields: [{ name: 'count', type: 'integer' }] }],
};

const brief = (problems: readonly ManifestProblem[]) =>
  problems.map(({ code, path, params }) => ({ code, path: path.join('.'), params }));

describe('manifestProblems', () => {
  it('finds nothing in a valid manifest', () => {
    expect(manifestProblems(tool)).toEqual([]);
  });

  it('names what kind of value failed', () => {
    const problems = manifestProblems({
      ...tool,
      id: 'Bad id',
      name: '',
      parameters: [
        { name: 'width', type: 'integer', label: 'Width', flag: '--width', default: 1.5 },
        { name: 'ratio', type: 'number', label: 'Ratio', flag: '--ratio', default: Number.NaN },
        { name: 'quiet', type: 'boolean', label: 'Quiet' },
        { name: 'mode', type: 'choice', label: 'Mode', choices: [] },
      ],
      stdin: [{ expect: 'Go?', send: 'y', timeout: 0 }],
    });
    expect(brief(problems)).toEqual([
      { code: 'format', path: 'id', params: {} },
      { code: 'empty', path: 'name', params: {} },
      { code: 'not-a-whole-number', path: 'parameters.0.default', params: {} },
      { code: 'not-a-number', path: 'parameters.1.default', params: {} },
      { code: 'missing', path: 'parameters.2.flag', params: {} },
      { code: 'too-small', path: 'parameters.3.choices', params: {} },
      { code: 'too-small', path: 'stdin.0.timeout', params: {} },
    ]);
  });

  it('follows the kind of result that fits best', () => {
    const problems = manifestProblems({
      ...tool,
      outputs: [{ name: 'rows', csv: '', columns: [] }],
    });
    expect(brief(problems)).toEqual([
      { code: 'empty', path: 'outputs.0.csv', params: {} },
      { code: 'too-small', path: 'outputs.0.columns', params: {} },
    ]);
  });

  it('carries the code and names of the schema rules', () => {
    const problems = manifestProblems({
      ...tool,
      parameters: [
        { name: 'input', type: 'path', label: 'Input', flag: '--input' },
        { name: 'input', type: 'string', label: 'Again', secret: true, default: 'x' },
      ],
      stdin: [{ send: '{{params.missing}}' }],
    });
    expect(brief(problems)).toEqual([
      { code: 'parameter-duplicate', path: 'parameters', params: { name: 'input' } },
      { code: 'answer-unknown-parameter', path: 'stdin.0.send', params: { name: 'missing' } },
      { code: 'secret-default', path: 'parameters.1.default', params: {} },
    ]);
  });

  it('reports parameters a result path cannot use', () => {
    const problems = manifestProblems({
      ...tool,
      parameters: [
        { name: 'input', type: 'path', label: 'Input', flag: '--input' },
        { name: 'token', type: 'string', label: 'Token', secret: true, env: 'TOKEN' },
      ],
      outputs: [
        { name: 'out', path: '{{params.input}}/{{params.gone}}/{{params.token}}', pick: 'folder' },
      ],
    });
    expect(brief(problems)).toEqual([
      { code: 'path-unknown-parameter', path: 'outputs.0.path', params: { name: 'gone' } },
      { code: 'path-secret-parameter', path: 'outputs.0.path', params: { name: 'token' } },
    ]);
  });

  it('names the part of a result that is declared twice', () => {
    const problems = manifestProblems({
      ...tool,
      outputs: [
        {
          name: 'sizes',
          csv: 'sizes.csv',
          columns: [
            { name: 'file', type: 'string' },
            { name: 'file', type: 'integer' },
          ],
        },
      ],
    });
    expect(brief(problems)).toEqual([
      {
        code: 'part-duplicate',
        path: 'outputs.0.columns',
        params: { part: 'column', name: 'file' },
      },
    ]);
  });

  it('reports extensions on a folder by code', () => {
    const problems = manifestProblems({
      ...tool,
      parameters: [
        { name: 'input', type: 'path', label: 'In', flag: '-i', pick: 'folder', extensions: ['x'] },
      ],
    });
    expect(brief(problems)).toEqual([
      { code: 'folder-extensions', path: 'parameters.0.extensions', params: {} },
    ]);
  });
});
