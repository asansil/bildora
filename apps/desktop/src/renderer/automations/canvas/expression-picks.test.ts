import { describe, expect, it } from 'vitest';
import { withPicked } from './expression-picks.js';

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
