/**
 * A rule of an If or a Switch written whole as an expression, and back. Each kind of rule has an
 * expression that holds exactly when the rule does, so a rule always turns into one; an expression
 * turns back into a rule only when it has the shape of one.
 */
import {
  EXIT_CODE_OPERATORS,
  ExpressionError,
  isExpressionValue,
  operatorsFor,
  parseCached,
  targetOf,
} from '@bildora/protocol';
import type {
  AutomationRule,
  BlockValue,
  ExpressionNode,
  ValueRuleOperator,
  ValueType,
} from '@bildora/protocol';

const RESULTS = ['completed', 'failed', 'skipped'] as const;

const SYMBOLS: Readonly<Partial<Record<ValueRuleOperator, string>>> = {
  equals: '==',
  'not-equals': '!=',
  'greater-than': '>',
  'less-than': '<',
  'at-least': '>=',
  'at-most': '<=',
};

const FUNCTIONS: Readonly<Partial<Record<ValueRuleOperator, string>>> = {
  contains: 'contains',
  'starts-with': 'starts',
  'ends-with': 'ends',
};

const EXIT_SYMBOLS = {
  equals: '==',
  'not-equals': '!=',
  'greater-than': '>',
  'less-than': '<',
  'at-least': '>=',
  'at-most': '<=',
} as const;

/** Operators that say no to a function: `not contains(…)`. */
const NEGATED: Readonly<Partial<Record<ValueRuleOperator, ValueRuleOperator>>> = {
  'not-contains': 'contains',
  'not-starts-with': 'starts-with',
  'not-ends-with': 'ends-with',
};

/** A text as an expression writes it, in double quotes. */
function quoted(text: string): string {
  const escaped = text
    .replaceAll('\\', '\\\\')
    .replaceAll('"', '\\"')
    .replaceAll('\n', '\\n')
    .replaceAll('\t', '\\t');
  return `"${escaped}"`;
}

/** An expression that can stand beside an operator as it is, or in brackets when it could not. */
function operand(text: string): string {
  const tree = parseCached(text);
  if (tree instanceof ExpressionError) return `(${text})`;
  return tree.kind === 'binary' || tree.kind === 'unary' ? `(${text})` : text;
}

function valueText(value: BlockValue | undefined): string {
  if (value === undefined) return '""';
  if (isExpressionValue(value)) return operand(value.expression);
  return typeof value === 'string' ? quoted(value) : String(value);
}

/** The expression that holds exactly when `rule` does. */
export function ruleAsExpression(rule: AutomationRule): string {
  switch (rule.field) {
    case 'expression':
      return rule.read.expression;
    case 'result':
      return `steps.${rule.block}.result ${rule.operator === 'is' ? '==' : '!='} ${quoted(rule.value)}`;
    case 'exit-code':
      return `steps.${rule.block}.exitCode ${EXIT_SYMBOLS[rule.operator]} ${valueText(rule.value)}`;
    case 'value':
      break;
  }
  const read = operand(rule.read.expression);
  const symbol = SYMBOLS[rule.operator];
  if (symbol !== undefined) return `${read} ${symbol} ${valueText(rule.value)}`;
  const call = FUNCTIONS[rule.operator];
  if (call !== undefined) return `${call}(${rule.read.expression}, ${valueText(rule.value)})`;
  const negated = NEGATED[rule.operator];
  const negatedCall = negated === undefined ? undefined : FUNCTIONS[negated];
  if (negatedCall !== undefined) {
    return `not ${negatedCall}(${rule.read.expression}, ${valueText(rule.value)})`;
  }
  switch (rule.operator) {
    case 'is-empty':
      return `length(${rule.read.expression}) == 0`;
    case 'is-not-empty':
      return `length(${rule.read.expression}) > 0`;
    case 'is-true':
      return `${read} == true`;
    case 'is-false':
      return `${read} == false`;
    case 'exists':
      return `exists(${rule.read.expression})`;
    default:
      return `not exists(${rule.read.expression})`;
  }
}

/** `text` without brackets around the whole of it, which an expression on its own does not need. */
function unwrapped(text: string): string {
  let inner = text.trim();
  while (inner.startsWith('(') && inner.endsWith(')')) {
    let depth = 0;
    let quoted = false;
    let closesEarly = false;
    for (let at = 0; at < inner.length - 1; at += 1) {
      const char = inner.charAt(at);
      if (quoted) {
        if (char === '\\') at += 1;
        else if (char === '"') quoted = false;
      } else if (char === '"') quoted = true;
      else if (char === '(') depth += 1;
      else if (char === ')') depth -= 1;
      if (depth === 0) {
        closesEarly = true;
        break;
      }
    }
    if (closesEarly) break;
    inner = inner.slice(1, -1).trim();
  }
  return inner;
}

/** A plain value an expression node writes, or undefined when it has to be worked out. */
function literal(node: ExpressionNode): string | number | boolean | undefined {
  switch (node.kind) {
    case 'number':
    case 'text':
    case 'boolean':
      return node.value;
    case 'unary':
      return node.operator === '-' && node.operand.kind === 'number'
        ? -node.operand.value
        : undefined;
    default:
      return undefined;
  }
}

/** The block a name reads the result or the exit code of. */
function readsOfBlock(node: ExpressionNode, kind: 'result' | 'exit-code'): string | undefined {
  if (node.kind !== 'name') return undefined;
  try {
    const target = targetOf(node);
    return target.kind === kind ? target.block : undefined;
  } catch {
    return undefined;
  }
}

function isResult(value: unknown): value is (typeof RESULTS)[number] {
  return (RESULTS as readonly unknown[]).includes(value);
}

/**
 * The rule an expression says, when it has the shape of one: a comparison, `contains`, `starts`,
 * `ends`, `exists` or `not exists`. `typeOf` gives the type of what a rule would read, so that an
 * operator that does not fit it is refused.
 */
export function ruleFromExpression(
  text: string,
  typeOf: (expression: string) => ValueType | undefined,
): AutomationRule | undefined {
  const tree = parseCached(text);
  if (tree instanceof ExpressionError) return undefined;
  const source = (node: ExpressionNode): string =>
    unwrapped(text.slice(node.span.start, node.span.end));
  const compared = (node: ExpressionNode): BlockValue =>
    literal(node) ?? { expression: source(node) };
  const fits = (read: string, operator: ValueRuleOperator): boolean => {
    const type = typeOf(read);
    return type === undefined || operatorsFor(type).includes(operator);
  };
  const onValue = (
    read: string,
    operator: ValueRuleOperator,
    value?: BlockValue,
  ): AutomationRule | undefined =>
    fits(read, operator)
      ? {
          field: 'value',
          read: { expression: read },
          operator,
          ...(value === undefined ? {} : { value }),
        }
      : undefined;

  if (tree.kind === 'unary' && tree.operator === 'not') {
    const inner = tree.operand;
    if (inner.kind !== 'call') return undefined;
    const [first, second] = inner.args;
    if (inner.name === 'exists' && inner.args.length === 1 && first !== undefined) {
      return onValue(source(first), 'not-exists');
    }
    const operator = (Object.keys(NEGATED) as ValueRuleOperator[]).find((key) => {
      const negated = NEGATED[key];
      return negated !== undefined && FUNCTIONS[negated] === inner.name;
    });
    if (
      operator === undefined ||
      inner.args.length !== 2 ||
      first === undefined ||
      second === undefined
    ) {
      return undefined;
    }
    return onValue(source(first), operator, compared(second));
  }
  if (tree.kind === 'call') {
    const [first, second] = tree.args;
    if (tree.name === 'exists' && tree.args.length === 1 && first !== undefined) {
      return onValue(source(first), 'exists');
    }
    const operator = (Object.keys(FUNCTIONS) as ValueRuleOperator[]).find(
      (key) => FUNCTIONS[key] === tree.name,
    );
    if (
      operator === undefined ||
      tree.args.length !== 2 ||
      first === undefined ||
      second === undefined
    ) {
      return undefined;
    }
    return onValue(source(first), operator, compared(second));
  }
  if (tree.kind !== 'binary') return undefined;
  const { left, right, operator: symbol } = tree;
  const operator = (Object.keys(SYMBOLS) as ValueRuleOperator[]).find(
    (key) => SYMBOLS[key] === symbol,
  );
  if (operator === undefined) return undefined;
  const plain = literal(right);

  const resultBlock = readsOfBlock(left, 'result');
  if (resultBlock !== undefined && isResult(plain) && (symbol === '==' || symbol === '!=')) {
    return {
      block: resultBlock,
      field: 'result',
      operator: symbol === '==' ? 'is' : 'is-not',
      value: plain,
    };
  }
  const codeBlock = readsOfBlock(left, 'exit-code');
  if (codeBlock !== undefined && (EXIT_CODE_OPERATORS as readonly string[]).includes(operator)) {
    const exitOperator = operator as (typeof EXIT_CODE_OPERATORS)[number];
    if (typeof plain === 'number' && Number.isInteger(plain)) {
      return { block: codeBlock, field: 'exit-code', operator: exitOperator, value: plain };
    }
    return plain === undefined
      ? {
          block: codeBlock,
          field: 'exit-code',
          operator: exitOperator,
          value: { expression: source(right) },
        }
      : undefined;
  }
  if (
    left.kind === 'call' &&
    left.name === 'length' &&
    left.args.length === 1 &&
    plain === 0 &&
    left.args[0] !== undefined
  ) {
    const read = source(left.args[0]);
    if (symbol === '==') return onValue(read, 'is-empty');
    if (symbol === '>' || symbol === '!=') return onValue(read, 'is-not-empty');
  }
  return onValue(source(left), operator, compared(right));
}
