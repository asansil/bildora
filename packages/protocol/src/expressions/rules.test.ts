import { describe, expect, it } from 'vitest';
import { acceptsOperator, comparedType, operatorsFor, valueRuleHolds } from './rules.js';

describe('rules on values', () => {
  it('offers the operators that fit each type', () => {
    expect(operatorsFor('boolean')).toEqual(['equals', 'not-equals']);
    expect(operatorsFor('list')).toEqual(['contains', 'not-contains', 'is-empty', 'is-not-empty']);
    expect(operatorsFor('text')).toContain('not-starts-with');
    expect(operatorsFor('path')).toEqual([...operatorsFor('text'), 'exists', 'not-exists']);
    expect(operatorsFor('integer')).toEqual([
      'equals',
      'not-equals',
      'greater-than',
      'less-than',
      'at-least',
      'at-most',
    ]);
  });

  it('still accepts is yes and is no from older files', () => {
    expect(acceptsOperator('boolean', 'is-true')).toBe(true);
    expect(acceptsOperator('text', 'is-true')).toBe(false);
  });

  it('works out the negated text operators', () => {
    expect(comparedType('list', 'not-contains')).toBe('text');
    expect(valueRuleHolds('not-contains', 'a log', 'err')).toBe(true);
    expect(valueRuleHolds('not-contains', ['a', 'b'], 'a')).toBe(false);
    expect(valueRuleHolds('not-starts-with', 'report.log', 'rep')).toBe(false);
    expect(valueRuleHolds('not-ends-with', 'report.log', '.txt')).toBe(true);
  });
});
