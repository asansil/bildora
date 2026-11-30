import { describe, expect, it } from 'vitest';
import type { AutomationRule, ValueType } from '@bildora/protocol';
import {
  conditionAsExpression,
  conditionFromExpression,
  ruleAsExpression,
  ruleFromExpression,
} from './rule-expressions.js';

const TYPES: Readonly<Record<string, ValueType>> = {
  'steps.Scan.outputs.errors': 'integer',
  'inputs.tag': 'text',
  'inputs.log': 'path',
  'inputs.strict': 'boolean',
  'steps.Scan.outputs.lines': 'list',
};
const typeOf = (expression: string): ValueType | undefined => TYPES[expression];

describe('rules written as expressions', () => {
  const rules: readonly [AutomationRule, string][] = [
    [
      { block: 'Scan', field: 'result', operator: 'is', value: 'completed' },
      'steps.Scan.result == "completed"',
    ],
    [
      { block: 'Scan', field: 'result', operator: 'is-not', value: 'failed' },
      'steps.Scan.result != "failed"',
    ],
    [
      { block: 'Scan', field: 'exit-code', operator: 'greater-than', value: 2 },
      'steps.Scan.exitCode > 2',
    ],
    [
      { block: 'Scan', field: 'exit-code', operator: 'less-than', value: -1 },
      'steps.Scan.exitCode < -1',
    ],
    [
      {
        block: 'Scan',
        field: 'exit-code',
        operator: 'equals',
        value: { expression: 'steps.Check.exitCode' },
      },
      'steps.Scan.exitCode == steps.Check.exitCode',
    ],
    [
      {
        field: 'value',
        read: { expression: 'steps.Scan.outputs.errors' },
        operator: 'at-least',
        value: 3,
      },
      'steps.Scan.outputs.errors >= 3',
    ],
    [
      { field: 'value', read: { expression: 'inputs.tag' }, operator: 'equals', value: 'say "hi"' },
      'inputs.tag == "say \\"hi\\""',
    ],
    [
      { field: 'value', read: { expression: 'inputs.tag' }, operator: 'starts-with', value: 'v' },
      'starts(inputs.tag, "v")',
    ],
    [
      {
        field: 'value',
        read: { expression: 'steps.Scan.outputs.lines' },
        operator: 'contains',
        value: { expression: 'inputs.tag' },
      },
      'contains(steps.Scan.outputs.lines, inputs.tag)',
    ],
    [
      { field: 'value', read: { expression: 'inputs.tag' }, operator: 'is-empty' },
      'length(inputs.tag) == 0',
    ],
    [
      { field: 'value', read: { expression: 'inputs.tag' }, operator: 'is-not-empty' },
      'length(inputs.tag) > 0',
    ],
    [
      {
        field: 'value',
        read: { expression: 'inputs.strict' },
        operator: 'not-equals',
        value: false,
      },
      'inputs.strict != false',
    ],
    [
      { block: 'Scan', field: 'exit-code', operator: 'at-most', value: 1 },
      'steps.Scan.exitCode <= 1',
    ],
    [
      { field: 'value', read: { expression: 'inputs.tag' }, operator: 'not-contains', value: 'x' },
      'not contains(inputs.tag, "x")',
    ],
    [
      {
        field: 'value',
        read: { expression: 'inputs.log' },
        operator: 'not-ends-with',
        value: '.log',
      },
      'not ends(inputs.log, ".log")',
    ],
    [
      { field: 'value', read: { expression: 'inputs.log' }, operator: 'exists' },
      'exists(inputs.log)',
    ],
    [
      { field: 'value', read: { expression: 'inputs.log' }, operator: 'not-exists' },
      'not exists(inputs.log)',
    ],
    [
      {
        field: 'value',
        read: { expression: 'steps.Scan.outputs.errors' },
        operator: 'equals',
        value: { expression: 'inputs.tag' },
      },
      'steps.Scan.outputs.errors == inputs.tag',
    ],
  ];

  it.each(rules)('writes %j and reads it back', (rule, expression) => {
    expect(ruleAsExpression(rule)).toBe(expression);
    expect(ruleFromExpression(expression, typeOf)).toEqual(rule);
  });

  it('puts what is worked out in brackets beside an operator', () => {
    expect(
      ruleAsExpression({
        field: 'value',
        read: { expression: 'steps.Scan.outputs.errors + 1' },
        operator: 'greater-than',
        value: { expression: 'length(inputs.tag) * 2' },
      }),
    ).toBe('(steps.Scan.outputs.errors + 1) > (length(inputs.tag) * 2)');
    expect(
      ruleFromExpression('(steps.Scan.outputs.errors + 1) > (length(inputs.tag) * 2)', typeOf),
    ).toMatchObject({
      read: { expression: 'steps.Scan.outputs.errors + 1' },
      value: { expression: 'length(inputs.tag) * 2' },
    });
  });

  it('keeps an expression rule as it is written', () => {
    expect(ruleAsExpression({ field: 'expression', read: { expression: 'a.b or c.d' } })).toBe(
      'a.b or c.d',
    );
  });

  it('refuses expressions without the shape of one rule', () => {
    expect(ruleFromExpression('inputs.tag == "a" and inputs.strict', typeOf)).toBeUndefined();
    expect(ruleFromExpression('upper(inputs.tag)', typeOf)).toBeUndefined();
    expect(ruleFromExpression('steps.Scan.outputs.errors +', typeOf)).toBeUndefined();
    // Text cannot be greater than something, as a rule.
    expect(ruleFromExpression('inputs.tag > "a"', typeOf)).toBeUndefined();
  });

  it('still writes the yes or no operators of older files', () => {
    expect(
      ruleAsExpression({
        field: 'value',
        read: { expression: 'inputs.strict' },
        operator: 'is-false',
      }),
    ).toBe('inputs.strict == false');
  });

  it('compares with yes or no when what is read is not yes or no', () => {
    expect(ruleFromExpression('inputs.tag == true', typeOf)).toEqual({
      field: 'value',
      read: { expression: 'inputs.tag' },
      operator: 'equals',
      value: true,
    });
  });
});

describe('a While condition as rules', () => {
  it('splits a chain of and or or into rules, and joins them back', () => {
    const text = 'steps.Scan.result == "failed" or steps.Scan.outputs.errors > 2';
    const condition = conditionFromExpression(text, typeOf);
    expect(condition).toEqual({
      match: 'any',
      rules: [
        { block: 'Scan', field: 'result', operator: 'is', value: 'failed' },
        {
          field: 'value',
          read: { expression: 'steps.Scan.outputs.errors' },
          operator: 'greater-than',
          value: 2,
        },
      ],
    });
    expect(conditionAsExpression(condition)).toBe(text);
  });

  it('keeps a part with no shape of a rule as an expression, in brackets when it joins others', () => {
    const condition = conditionFromExpression(
      'inputs.strict == true and (inputs.tag == "a" or upper(inputs.tag) == "B")',
      typeOf,
    );
    expect(condition.match).toBe('all');
    expect(condition.rules[1]).toEqual({
      field: 'expression',
      read: { expression: 'inputs.tag == "a" or upper(inputs.tag) == "B"' },
    });
    expect(conditionAsExpression(condition)).toBe(
      'inputs.strict == true and (inputs.tag == "a" or upper(inputs.tag) == "B")',
    );
  });

  it('keeps text that does not parse as one expression rule', () => {
    expect(conditionFromExpression('inputs.tag ==', typeOf)).toEqual({
      match: 'all',
      rules: [{ field: 'expression', read: { expression: 'inputs.tag ==' } }],
    });
    expect(conditionAsExpression(conditionFromExpression('not exists(inputs.log)', typeOf))).toBe(
      'not exists(inputs.log)',
    );
  });
});
