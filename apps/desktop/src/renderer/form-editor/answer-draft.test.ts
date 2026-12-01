import { describe, expect, it } from 'vitest';
import {
  duplicatedAnswer,
  newAnswer,
  secondsFromText,
  withAnswers,
  withExpect,
  withTimeout,
} from './answer-draft.js';
import type { FormDraft } from './form-draft.js';

const draft = {
  schemaVersion: 1,
  id: 'resize',
  name: 'Resize',
  version: '1.0.0',
  level: 1,
  run: { program: 'resize.py', args: [] },
  permissions: [],
  leftoverProcesses: 'end',
  parameters: [],
  outputs: [],
} as FormDraft;

describe('withAnswers', () => {
  it('sets the answers and leaves the key out when none are left', () => {
    const answered = withAnswers(draft, [{ send: 'y' }]);
    expect(answered.stdin).toEqual([{ send: 'y' }]);
    expect('stdin' in withAnswers(answered, [])).toBe(false);
  });
});

describe('an answer', () => {
  it('waits for a text, or follows the one before when it is empty', () => {
    const waiting = withExpect(newAnswer(), 'Overwrite? (y/n)');
    expect(waiting).toEqual({ send: '', expect: 'Overwrite? (y/n)' });
    expect(withExpect(waiting, '')).toEqual({ send: '' });
  });

  it('keeps its own time limit, or none', () => {
    const limited = withTimeout({ send: 'y', expect: '?' }, 5);
    expect(limited.timeout).toBe(5);
    expect(withTimeout(limited, undefined)).toEqual({ send: 'y', expect: '?' });
  });

  it('reads the seconds, keeping what cannot be seconds for the checks', () => {
    expect(secondsFromText(' ')).toBeUndefined();
    expect(secondsFromText('12')).toBe(12);
    expect(secondsFromText('1.5')).toBe(1.5);
  });

  it('is copied right after itself', () => {
    expect(duplicatedAnswer([{ send: 'a' }, { send: 'b' }], 0)).toEqual([
      { send: 'a' },
      { send: 'a' },
      { send: 'b' },
    ]);
  });
});
