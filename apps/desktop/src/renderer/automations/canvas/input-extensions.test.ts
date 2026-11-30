import { describe, expect, it } from 'vitest';
import { extensionsOf } from './input-extensions.js';

describe('extensionsOf', () => {
  it('reads extensions however they are typed, without the dot or repeats', () => {
    expect(extensionsOf('log, .TXT; *.csv  log')).toEqual(['log', 'txt', 'csv']);
  });

  it('reads nothing from empty text, and leaves out what cannot be an extension', () => {
    expect(extensionsOf('')).toEqual([]);
    expect(extensionsOf(' , ')).toEqual([]);
    expect(extensionsOf('tar.gz, log')).toEqual(['log']);
  });
});
