import { describe, expect, it } from 'vitest';
import { listKey } from './list-navigation.js';

describe('listKey', () => {
  it('moves down and up, wrapping around the ends', () => {
    expect(listKey('ArrowDown', 0, 3)).toEqual({ kind: 'move', index: 1 });
    expect(listKey('ArrowDown', 2, 3)).toEqual({ kind: 'move', index: 0 });
    expect(listKey('ArrowUp', 0, 3)).toEqual({ kind: 'move', index: 2 });
    expect(listKey('ArrowUp', 2, 3)).toEqual({ kind: 'move', index: 1 });
  });

  it('leaves Home and End to the text field above the list', () => {
    expect(listKey('Home', 2, 5)).toBeUndefined();
    expect(listKey('End', 0, 5)).toBeUndefined();
  });

  it('treats a current choice past the end as the last one, as a list that shrank does', () => {
    expect(listKey('ArrowUp', 9, 3)).toEqual({ kind: 'move', index: 1 });
  });

  it('accepts with Enter, and with Tab only where a field completes what is typed', () => {
    expect(listKey('Enter', 1, 3)).toEqual({ kind: 'accept' });
    expect(listKey('Tab', 1, 3)).toBeUndefined();
    expect(listKey('Tab', 1, 3, { tabAccepts: true })).toEqual({ kind: 'accept' });
  });

  it('closes with Escape, even with nothing to choose', () => {
    expect(listKey('Escape', 0, 0)).toEqual({ kind: 'close' });
  });

  it('leaves every key but Escape to the field while the list is empty', () => {
    expect(listKey('ArrowDown', 0, 0)).toBeUndefined();
    expect(listKey('Enter', 0, 0)).toBeUndefined();
  });

  it('leaves typing to the field', () => {
    expect(listKey('a', 0, 3)).toBeUndefined();
    expect(listKey('Backspace', 0, 3)).toBeUndefined();
  });
});
