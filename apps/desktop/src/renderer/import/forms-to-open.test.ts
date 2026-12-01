import { describe, expect, it } from 'vitest';
import { formsToOpen } from './forms-to-open.js';

const programs = ['C:\\a.py', 'C:\\b.py', 'C:\\c.ps1'].map((program) => ({
  program,
  name: program,
}));

describe('formsToOpen', () => {
  it('gives the ids of the ticked programs, in the order they were added', () => {
    const registration = { registeredIds: ['a', 'b', 'c'], failures: [] };
    expect(formsToOpen(programs, registration, ['C:\\c.ps1', 'C:\\a.py'])).toEqual(['a', 'c']);
  });

  it('skips a program that failed, and keeps the ids after it in line', () => {
    const registration = {
      registeredIds: ['a', 'c'],
      failures: [{ program: 'C:\\b.py', message: 'No access' }],
    };
    expect(formsToOpen(programs, registration, ['C:\\b.py', 'C:\\c.ps1'])).toEqual(['c']);
  });

  it('opens nothing when no program was ticked', () => {
    const registration = { registeredIds: ['a', 'b', 'c'], failures: [] };
    expect(formsToOpen(programs, registration, [])).toEqual([]);
  });
});
