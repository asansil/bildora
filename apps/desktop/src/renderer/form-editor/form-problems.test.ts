import { manifestProblems, toolManifestSchema } from '@bildora/protocol';
import { describe, expect, it } from 'vitest';
import type { FormDraft } from './form-draft.js';
import { fieldMessages, formProblems, problemsIn } from './form-problems.js';

const valid = toolManifestSchema.parse({
  schemaVersion: 1,
  id: 'resize',
  name: 'Resize Images',
  version: '1.0.0',
  level: 1,
  run: { program: 'resize.py' },
  parameters: [
    { name: 'input', label: 'Images folder', type: 'path', pick: 'folder', flag: '--input' },
    { name: 'width', label: 'Width', type: 'integer', flag: '--width' },
  ],
  outputs: [
    {
      name: 'sizes',
      csv: 'sizes.csv',
      columns: [
        { name: 'file', type: 'string' },
        { name: 'width', type: 'integer' },
      ],
    },
  ],
}) as FormDraft;
const [input, width] = valid.parameters as [
  FormDraft['parameters'][number],
  FormDraft['parameters'][number],
];
const sizes = valid.outputs[0] as Extract<FormDraft['outputs'][number], { csv: string }>;
const [fileColumn] = sizes.columns as [(typeof sizes.columns)[number]];

/** What the editor shows for a draft, checked by the same schema as in the app. */
function check(draft: FormDraft) {
  return formProblems(manifestProblems(draft), draft);
}

describe('formProblems', () => {
  it('finds nothing in a valid draft', () => {
    expect(check(valid)).toEqual([]);
  });

  it('words identity problems by their field', () => {
    const problems = check({ ...valid, name: '', version: '1.0' });
    expect(problems).toEqual([
      {
        section: 'identity',
        field: 'name',
        where: 'Name',
        message: 'Give the tool a name.',
      },
      {
        section: 'identity',
        field: 'version',
        where: 'Version',
        message: 'Write it as three numbers, such as 1.0.0.',
      },
    ]);
  });

  it('marks the parameter row and field, named by its label', () => {
    const draft: FormDraft = {
      ...valid,
      parameters: [
        input,
        { name: 'width', label: 'Width', type: 'integer', flag: 'width', default: 1.5 } as never,
      ],
    };
    expect(check(draft)).toEqual([
      {
        section: 'parameters',
        row: 1,
        field: 'flag',
        where: 'Width',
        message: 'A flag starts with -, -- or /, such as --width.',
      },
      {
        section: 'parameters',
        row: 1,
        field: 'default',
        where: 'Width',
        message: 'The default must be a whole number, such as 800.',
      },
    ]);
  });

  it('marks each repeated name after the first', () => {
    const draft: FormDraft = {
      ...valid,
      parameters: [input, { ...width, name: 'input' }],
    };
    expect(check(draft)).toEqual([
      {
        section: 'parameters',
        row: 1,
        field: 'name',
        where: 'Width',
        message: 'Another parameter already uses the name input.',
      },
    ]);
  });

  it('numbers the value of a result it is about', () => {
    const draft: FormDraft = {
      ...valid,
      outputs: [{ ...sizes, csv: '', columns: [fileColumn, { name: '2nd', type: 'integer' }] }],
    };
    const problems = check(draft);
    expect(problems).toEqual([
      {
        section: 'results',
        row: 0,
        field: 'path',
        where: 'Result sizes',
        message: 'Say which file Bildora reads.',
      },
      {
        section: 'results',
        row: 0,
        field: 'values',
        item: 1,
        cell: 'name',
        where: 'Result sizes',
        message:
          'Column 2: The name must start with a letter and use only letters, digits, _ and -.',
      },
    ]);
    expect(problemsIn(problems, 'results', 0)).toHaveLength(2);
    expect(fieldMessages(problems, 'values', 1)).toHaveLength(1);
  });

  it('names a parameter a result path cannot use by its label', () => {
    const draft: FormDraft = {
      ...valid,
      parameters: [
        ...valid.parameters,
        { name: 'token', label: 'Token', type: 'string', secret: true, env: 'TOKEN' } as never,
      ],
      outputs: [{ name: 'out', path: '{{params.token}}/out', pick: 'folder' }],
    };
    expect(check(draft).map(({ message }) => message)).toEqual([
      'Its path uses "Token", which is secret, and no run keeps the value of a secret.',
    ]);
  });

  it('asks for an answer for a parameter typed only in the console', () => {
    const draft: FormDraft = {
      ...valid,
      parameters: [{ name: 'overwrite', label: 'Overwrite', type: 'string', stdin: true } as never],
      stdin: [{ expect: 'Sure?', send: 'y', timeout: 5 }, { send: '{{params.gone}}' }],
    };
    expect(
      check(draft).map(({ section, row, field, where }) => [section, row, field, where]),
    ).toEqual([
      ['parameters', 0, 'reach', 'Overwrite'],
      ['answers', 1, 'send', 'Answer 2'],
    ]);
  });
});
