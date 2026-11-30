import { describe, expect, it } from 'vitest';
import { choicesForPick, picksWhole, withPicked } from './expression-picks.js';

describe('a value picked into an expression', () => {
  it.each([
    ['', 'a.b'],
    ['steps.x.exitCode == ', 'steps.x.exitCode == a.b'],
    ['steps.x.exitCode ==', 'steps.x.exitCode == a.b'],
    ['x.y > 2 and', 'x.y > 2 and a.b'],
    ['join(', 'join(a.b'],
    ['join(x.y,', 'join(x.y, a.b'],
    ['x.y + 1', 'x.y + a.b'],
    ['x.y', 'a.b'],
    ['x.y == "some text"', 'x.y == a.b'],
    ['x.y == length(z.w)', 'x.y == a.b'],
    ['not', 'not a.b'],
  ])('%j becomes %j', (text, expected) => {
    expect(withPicked(text, 'a.b')).toBe(expected);
  });
});

describe('whether a pick takes the whole expression', () => {
  it.each([
    ['', true],
    ['x.y', true],
    ['length(x.y)', true],
    ['x.y + ', false],
    ['x.y + z.w', false],
    ['join(', false],
  ])('%j: %j', (text, whole) => {
    expect(picksWhole(text)).toBe(whole);
  });

  it('offers every value once the pick only has to fit what is around it', () => {
    const choice = {
      group: 'input',
      label: 'L',
      expression: 'inputs.l',
      type: 'list',
      fits: false,
    } as const;
    expect(choicesForPick([choice], undefined)[0]?.fits).toBe(false);
    expect(choicesForPick([choice], 'x.y')[0]?.fits).toBe(false);
    expect(choicesForPick([choice], 'length(')[0]?.fits).toBe(true);
  });
});
