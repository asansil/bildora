import { describe, expect, it } from 'vitest';
import {
  exactChoice,
  matchingChoices,
  referenceText,
  typedName,
  valueParts,
} from './value-references.js';
import type { ReferenceChoice } from './value-references.js';

const choices: ReferenceChoice[] = [
  { kind: 'params', name: 'input', label: 'Images folder' },
  { kind: 'params', name: 'overwrite', label: 'Overwrite existing files' },
  { kind: 'paths', name: 'photos', label: 'C:\\Users\\Ana\\Pictures' },
  { kind: 'paths', name: 'input', label: 'D:\\In' },
];

describe('valueParts', () => {
  it('splits text and references in order', () => {
    expect(valueParts('{{params.input}}\\sizes-{{paths.photos}}.csv')).toEqual([
      { kind: 'params', name: 'input', reference: '{{params.input}}' },
      { text: '\\sizes-' },
      { kind: 'paths', name: 'photos', reference: '{{paths.photos}}' },
      { text: '.csv' },
    ]);
  });

  it('leaves other double braces as text', () => {
    expect(valueParts('{{run.folder}} {x}')).toEqual([{ text: '{{run.folder}} {x}' }]);
    expect(valueParts('')).toEqual([]);
  });

  it('writes references back as the file holds them', () => {
    expect(referenceText('paths', 'photos')).toBe('{{paths.photos}}');
  });
});

describe('typedName', () => {
  it('finds the name after the last brace before the caret', () => {
    expect(typedName('out\\{ove')).toEqual({ name: 'ove', start: 4 });
    expect(typedName('{')).toEqual({ name: '', start: 0 });
    expect(typedName('{paths.ph')).toEqual({ name: 'paths.ph', start: 0 });
  });

  it('finds nothing once a space or a closing brace follows', () => {
    expect(typedName('{a b')).toBeUndefined();
    expect(typedName('{a}')).toBeUndefined();
    expect(typedName('plain')).toBeUndefined();
  });
});

describe('matchingChoices', () => {
  it('offers everything for a bare brace, parameters first', () => {
    expect(matchingChoices('', choices).map(({ kind, name }) => `${kind}.${name}`)).toEqual([
      'params.input',
      'params.overwrite',
      'paths.photos',
      'paths.input',
    ]);
  });

  it('puts names that start with the text before names and labels that hold it', () => {
    expect(matchingChoices('o', choices).map(({ name }) => name)).toEqual([
      'overwrite',
      'input',
      'photos',
    ]);
    expect(matchingChoices('images', choices).map(({ name }) => name)).toEqual(['input']);
  });

  it('keeps to one kind when the name is typed with it', () => {
    expect(matchingChoices('paths.', choices).map(({ name }) => name)).toEqual(['photos', 'input']);
  });
});

describe('exactChoice', () => {
  it('prefers a parameter, unless the kind is typed', () => {
    expect(exactChoice('input', choices)?.kind).toBe('params');
    expect(exactChoice('paths.input', choices)?.kind).toBe('paths');
    expect(exactChoice('inp', choices)).toBeUndefined();
  });
});
