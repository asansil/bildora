import { useId, useState } from 'react';
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';
import { Crosshair, Plus, Trash2 } from 'lucide-react';
import {
  CONDITION_RULES_MAX,
  EXIT_CODE_OPERATORS,
  VALUE_RULE_OPERATORS,
  comparable,
  comparedType,
  isExpressionValue,
  operatorsFor,
} from '@bildora/protocol';
import type {
  AutomationCondition,
  AutomationRule,
  BlockValue,
  ValueRule,
  ValueRuleOperator,
  ValueType,
} from '@bildora/protocol';
import { t } from '../../../shared/i18n/translate.js';
import { ContextMenu } from '../../shell/ContextMenu.js';
import type { MenuEntry } from '../../shell/menu-model.js';
import { without } from '../automation-draft.js';
import { ExpressionField } from './ExpressionField.js';
import { withPicked } from './expression-picks.js';
import { ValuePicker } from './ValuePicker.js';
import { readableValue } from './block-text.js';
import { Select } from './fields.js';
import { usePickWhip } from './pick-whip.js';
import type { PointMenu } from './pick-whip.js';
import { ruleAsExpression, ruleFromExpression } from './rule-expressions.js';
import { linkMenuItems } from './value-menu.js';
import { expressionType } from './values.js';
import type { ValueChoice, ValueContext } from './values.js';

const RESULT_OPERATORS = ['is', 'is-not'] as const;
const RESULTS = ['completed', 'failed', 'skipped'] as const;

type ResultRule = Extract<AutomationRule, { field: 'result' }>;
type ExitCodeRule = Extract<AutomationRule, { field: 'exit-code' }>;

/** A choice as a list names it, with where it comes from. */
export function choiceLabel(choice: ValueChoice, nameOf: (id: string) => string): string {
  if (choice.group === 'run') return choice.label;
  if (choice.block === undefined) return t('canvas.choiceInput', { label: choice.label });
  return t('canvas.choiceOf', { block: nameOf(choice.block), label: choice.label });
}

/** What a rule compares with when it is first made, by the type it compares. */
function startingValue(type: ValueType | undefined): BlockValue | undefined {
  switch (type) {
    case undefined:
      return undefined;
    case 'integer':
    case 'number':
      return 0;
    case 'boolean':
      return true;
    default:
      return '';
  }
}

/** A rule reading a value, with the first operator its type allows. */
export function valueRule(expression: string, type: ValueType | undefined): ValueRule {
  const operator = type === undefined ? 'equals' : (operatorsFor(type)[0] ?? 'equals');
  const value = startingValue(comparedType(type ?? 'text', operator));
  return {
    field: 'value',
    read: { expression },
    operator,
    ...(value === undefined ? {} : { value }),
  };
}

/** The rule a choice of the Value list makes, keeping what still fits of `rule`. */
function ruleReading(
  rule: AutomationRule,
  choice: { readonly expression: string; readonly reads?: 'result' | 'exit-code' },
  typeOf: (expression: string) => ValueType | undefined,
): AutomationRule {
  const block = choice.expression.split('.')[1] ?? '';
  if (choice.reads === 'result') {
    return rule.field === 'result'
      ? { ...rule, block }
      : { block, field: 'result', operator: 'is', value: 'completed' };
  }
  if (choice.reads === 'exit-code') {
    return rule.field === 'exit-code'
      ? { ...rule, block }
      : { block, field: 'exit-code', operator: 'equals', value: 0 };
  }
  const { expression } = choice;
  const type = typeOf(expression);
  if (rule.field !== 'value') return valueRule(expression, type);
  const before = typeOf(rule.read.expression);
  const fits = type === undefined || operatorsFor(type).includes(rule.operator);
  const sameCompare =
    comparedType(type ?? 'text', rule.operator) === comparedType(before ?? 'text', rule.operator);
  return fits && sameCompare ? { ...rule, read: { expression } } : valueRule(expression, type);
}

/** A value to compare with as typed: a number where one is wanted, and `=` starts an expression. */
function typedValue(text: string, wanted: ValueType): BlockValue | undefined {
  if (text.trimStart().startsWith('=')) {
    const expression = text.trimStart().slice(1).trim();
    return expression === '' ? undefined : { expression };
  }
  if ((wanted === 'integer' || wanted === 'number') && text.trim() !== '') {
    const number = Number(text);
    if (Number.isFinite(number) && (wanted === 'number' || Number.isInteger(number))) {
      return number;
    }
    // An exit code is a whole number, or nothing a file could keep.
    return wanted === 'integer' ? undefined : text;
  }
  return text;
}

function valueText(value: BlockValue | undefined): string {
  if (isExpressionValue(value)) return `= ${value.expression}`;
  return String(value ?? '');
}

interface Whip {
  readonly start: ReturnType<typeof usePickWhip>['start'];
  readonly menu: (menu: PointMenu) => void;
}

/**
 * What a rule compares with: typed, linked by typing `=`, or picked with the pick-whip. Yes or no
 * is a list until it is linked.
 */
function WithField({
  wanted,
  value,
  choices,
  nameOf,
  whip,
  onChange,
}: {
  readonly wanted: ValueType;
  readonly value: BlockValue | undefined;
  readonly choices: readonly ValueChoice[];
  readonly nameOf: (id: string) => string;
  readonly whip: Whip;
  readonly onChange: (value: BlockValue) => void;
}) {
  const id = useId();
  /** What is typed, while it is being typed. */
  const [draft, setDraft] = useState<string | undefined>();
  const label = t('canvas.ruleValue');
  const fitting = choices.map((choice) => ({
    ...choice,
    fits: choice.reads !== 'result' && comparable(choice.type, wanted),
  }));
  const link = (choice: ValueChoice): void => {
    setDraft(undefined);
    onChange({ expression: choice.expression });
  };
  const field =
    wanted === 'boolean' && !isExpressionValue(value) ? (
      <Select
        label={label}
        value={value === false ? 'false' : 'true'}
        options={[
          { value: 'true', label: t('canvas.yes') },
          { value: 'false', label: t('canvas.no') },
        ]}
        onChange={(choice) => {
          onChange(choice === 'true');
        }}
      />
    ) : (
      <div className="field">
        <label className="field-label" htmlFor={id}>
          {label}
        </label>
        <div className="field-row">
          <input
            id={id}
            value={draft ?? valueText(value)}
            spellCheck={false}
            {...(wanted === 'integer' || wanted === 'number' ? { inputMode: 'decimal' } : {})}
            onChange={(event) => {
              const next = event.target.value;
              setDraft(next);
              const typed = typedValue(next, wanted);
              if (typed !== undefined) onChange(typed);
            }}
            onBlur={() => {
              setDraft(undefined);
            }}
          />
        </div>
      </div>
    );
  return (
    <div className="value-field">
      {field}
      <button
        type="button"
        className="pick-whip"
        aria-label={t('canvas.pickWhip', { label })}
        title={t('canvas.pickWhip', { label })}
        onPointerDown={(event) => {
          whip.start(event, {
            choices: fitting,
            label: t('canvas.fieldMenu', { label }),
            pick: link,
          });
        }}
        onClick={(event) => {
          if (event.detail === 0) {
            const box = event.currentTarget.getBoundingClientRect();
            whip.menu({
              x: box.left,
              y: box.bottom,
              label: t('canvas.fieldMenu', { label }),
              items: linkMenuItems(fitting, nameOf, link),
            });
          }
        }}
      >
        <Crosshair className="icon" aria-hidden="true" />
      </button>
    </div>
  );
}

/**
 * A rule written whole as an expression, kept as typed while it is empty. Its pick-whip adds a value
 * after an operator, or else puts it in place of the last value.
 */
function ExpressionRuleField({
  expression,
  choices,
  nameOf,
  whip,
  onChange,
}: {
  readonly expression: string;
  readonly choices: readonly ValueChoice[];
  readonly nameOf: (id: string) => string;
  readonly whip: Whip;
  readonly onChange: (expression: string) => void;
}) {
  const [draft, setDraft] = useState<string | undefined>();
  const label = t('canvas.ruleCondition');
  const text = draft ?? expression;
  const pick = (choice: ValueChoice): void => {
    const next = withPicked(text, choice.expression);
    setDraft(next);
    onChange(next);
  };
  return (
    <div className="value-field">
      <ExpressionField
        label={label}
        text={text}
        shown={{ kind: 'unknown' }}
        choices={choices}
        nameOf={nameOf}
        onChange={(next) => {
          setDraft(next);
          if (next.trim() !== '') onChange(next);
        }}
        onUnlink={() => {
          // A rule needs something to check, so an empty one waits for more.
        }}
      />
      <button
        type="button"
        className="pick-whip"
        aria-label={t('canvas.pickWhip', { label })}
        title={t('canvas.pickWhip', { label })}
        onPointerDown={(event) => {
          whip.start(event, { choices, label: t('canvas.fieldMenu', { label }), pick });
        }}
        onClick={(event) => {
          if (event.detail === 0) {
            const box = event.currentTarget.getBoundingClientRect();
            whip.menu({
              x: box.left,
              y: box.bottom,
              label: t('canvas.fieldMenu', { label }),
              items: linkMenuItems(choices, nameOf, pick),
            });
          }
        }}
      >
        <Crosshair className="icon" aria-hidden="true" />
      </button>
    </div>
  );
}

/** One rule as fields: what it reads, how it compares and with what. */
function RuleFields({
  rule,
  choices,
  nameOf,
  typeOf,
  whip,
  onChange,
}: {
  readonly rule: Exclude<AutomationRule, { field: 'expression' }>;
  readonly choices: readonly ValueChoice[];
  readonly nameOf: (id: string) => string;
  readonly typeOf: (expression: string) => ValueType | undefined;
  readonly whip: Whip;
  readonly onChange: (rule: AutomationRule) => void;
}) {
  const valueLabel = t('canvas.ruleValueChoice');
  const read =
    rule.field === 'value'
      ? rule.read.expression
      : `steps.${rule.block}.${rule.field === 'result' ? 'result' : 'exitCode'}`;
  const chosen = choices.find(({ expression }) => expression === read);
  const text =
    chosen !== undefined
      ? choiceLabel(chosen, nameOf)
      : rule.field === 'value'
        ? `= ${read}`
        : readableValue(read, nameOf);
  const pick = (choice: ValueChoice): void => {
    onChange(ruleReading(rule, choice, typeOf));
  };

  const valueField = (
    <ValuePicker
      label={valueLabel}
      choices={choices}
      text={text}
      nameOf={nameOf}
      onPick={pick}
      onExpression={(expression) => {
        onChange(ruleReading(rule, { expression }, typeOf));
      }}
      onWhip={(event) => {
        whip.start(event, {
          choices,
          label: t('canvas.fieldMenu', { label: valueLabel }),
          pick,
        });
      }}
      onWhipKey={({ x, y }) => {
        whip.menu({
          x,
          y,
          label: t('canvas.fieldMenu', { label: valueLabel }),
          items: linkMenuItems(choices, nameOf, pick),
        });
      }}
    />
  );

  if (rule.field === 'result') {
    return (
      <>
        {valueField}
        <Select
          label={t('canvas.ruleOperator')}
          value={rule.operator}
          options={RESULT_OPERATORS.map((value) => ({
            value,
            label: t(`canvas.operator.${value}`),
          }))}
          onChange={(operator) => {
            onChange({ ...rule, operator } satisfies ResultRule);
          }}
        />
        <Select
          label={t('canvas.ruleValue')}
          value={rule.value}
          options={RESULTS.map((value) => ({ value, label: t(`canvas.result.${value}`) }))}
          onChange={(value) => {
            onChange({ ...rule, value } satisfies ResultRule);
          }}
        />
      </>
    );
  }
  if (rule.field === 'exit-code') {
    return (
      <>
        {valueField}
        <Select
          label={t('canvas.ruleOperator')}
          value={rule.operator}
          options={EXIT_CODE_OPERATORS.map((value) => ({
            value,
            label: t(`canvas.operator.${value}`),
          }))}
          onChange={(operator) => {
            onChange({ ...rule, operator } satisfies ExitCodeRule);
          }}
        />
        <WithField
          wanted="integer"
          value={rule.value}
          choices={choices}
          nameOf={nameOf}
          whip={whip}
          onChange={(value) => {
            if (isExpressionValue(value) || typeof value === 'number') {
              onChange({ ...rule, value } satisfies ExitCodeRule);
            }
          }}
        />
      </>
    );
  }
  return (
    <ValueRuleFields
      rule={asOffered(rule)}
      valueField={valueField}
      choices={choices}
      nameOf={nameOf}
      typeOf={typeOf}
      whip={whip}
      onChange={onChange}
    />
  );
}

/** A rule as the editor offers it: `is yes` and `is no` of older files read as is yes or no. */
function asOffered(rule: ValueRule): ValueRule {
  if (rule.operator !== 'is-true' && rule.operator !== 'is-false') return rule;
  return { ...rule, operator: 'equals', value: rule.operator === 'is-true' };
}

/** A rule on a value: how it compares, with operators that fit what it reads, and with what. */
function ValueRuleFields({
  rule,
  valueField,
  choices,
  nameOf,
  typeOf,
  whip,
  onChange,
}: {
  readonly rule: ValueRule;
  readonly valueField: ReactNode;
  readonly choices: readonly ValueChoice[];
  readonly nameOf: (id: string) => string;
  readonly typeOf: (expression: string) => ValueType | undefined;
  readonly whip: Whip;
  readonly onChange: (rule: AutomationRule) => void;
}) {
  const type = typeOf(rule.read.expression);
  const operators: readonly ValueRuleOperator[] =
    type === undefined ? VALUE_RULE_OPERATORS : operatorsFor(type);
  const wanted = comparedType(type ?? 'text', rule.operator);
  return (
    <>
      {valueField}
      <Select
        label={t('canvas.ruleOperator')}
        value={rule.operator}
        options={operators.map((operator) => ({
          value: operator,
          label: t(`canvas.valueOperator.${operator}`),
        }))}
        onChange={(operator) => {
          const nextWanted = comparedType(type ?? 'text', operator);
          const value = nextWanted === wanted ? rule.value : startingValue(nextWanted);
          const rest = without(rule, 'value');
          onChange({ ...rest, operator, ...(value === undefined ? {} : { value }) });
        }}
      />
      {wanted === undefined ? null : (
        <WithField
          wanted={wanted}
          value={rule.value}
          choices={choices}
          nameOf={nameOf}
          whip={whip}
          onChange={(value) => {
            onChange({ ...rule, value });
          }}
        />
      )}
    </>
  );
}

export interface ConditionEditorProps {
  readonly condition: AutomationCondition;
  /** The If or Switch the condition belongs to. */
  readonly blockId: string;
  /**
   * What a rule can read: values from before the block, and how blocks before it ended and the
   * exit codes they left.
   */
  readonly choices: readonly ValueChoice[];
  readonly context: ValueContext;
  readonly nameOf: (id: string) => string;
  /** What choosing all or any rules is called, which says what the condition decides. */
  readonly matchLabel?: string;
  readonly onChange: (condition: AutomationCondition) => void;
}

/**
 * One group of fields per rule: the value it reads, how it compares and with what. A rule's menu
 * writes it as one expression, and turns an expression back into fields when it has the shape of a
 * rule.
 */
export function ConditionEditor({
  condition,
  blockId,
  choices,
  context,
  nameOf,
  matchLabel = t('canvas.match'),
  onChange,
}: ConditionEditorProps) {
  const [menu, setMenu] = useState<PointMenu | undefined>();
  const pickWhip = usePickWhip(setMenu);
  const whip: Whip = { start: pickWhip.start, menu: setMenu };
  const typeOf = (expression: string): ValueType | undefined =>
    choices.find((choice) => choice.expression === expression)?.type ??
    expressionType(context, expression, blockId);

  const setRule = (index: number, rule: AutomationRule): void => {
    onChange({
      ...condition,
      rules: condition.rules.map((item, position) => (position === index ? rule : item)),
    });
  };
  const removeRule = (index: number): void => {
    onChange({
      ...condition,
      rules: condition.rules.filter((_rule, position) => position !== index),
    });
  };
  const ruleMenu = (index: number, rule: AutomationRule, x: number, y: number): void => {
    const asFields =
      rule.field === 'expression' ? ruleFromExpression(rule.read.expression, typeOf) : undefined;
    const items: MenuEntry[] = [
      rule.field === 'expression'
        ? {
            label: t('canvas.ruleAsFields'),
            ...(asFields === undefined ? { disabled: true } : {}),
            run: () => {
              if (asFields !== undefined) setRule(index, asFields);
            },
          }
        : {
            label: t('canvas.ruleAsExpression'),
            run: () => {
              setRule(index, { field: 'expression', read: { expression: ruleAsExpression(rule) } });
            },
          },
      ...(condition.rules.length > 1
        ? [
            'separator' as const,
            {
              label: t('canvas.removeRule'),
              run: () => {
                removeRule(index);
              },
            },
          ]
        : []),
    ];
    setMenu({ x, y, label: t('canvas.ruleNumber', { number: index + 1 }), items });
  };

  /** A new rule reads how the first block before it ended, or else the first value it can. */
  const startingRule = (): AutomationRule => {
    const result = choices.find(({ reads }) => reads === 'result');
    const [first] = choices;
    if (result === undefined && first !== undefined) {
      return valueRule(first.expression, first.type);
    }
    return {
      block: result?.block ?? 'start',
      field: 'result',
      operator: 'is',
      value: 'completed',
    };
  };

  return (
    <div className="condition">
      {condition.rules.length > 1 ? (
        <Select
          label={matchLabel}
          value={condition.match}
          options={[
            { value: 'all', label: t('canvas.matchAll') },
            { value: 'any', label: t('canvas.matchAny') },
          ]}
          onChange={(match) => {
            onChange({ ...condition, match });
          }}
        />
      ) : null}
      {condition.rules.map((rule, index) => (
        <fieldset
          key={index}
          className="condition-rule"
          data-testid="condition-rule"
          onContextMenu={(event: MouseEvent<HTMLFieldSetElement>) => {
            event.preventDefault();
            ruleMenu(index, rule, event.clientX, event.clientY);
          }}
          onKeyDown={(event: KeyboardEvent<HTMLFieldSetElement>) => {
            if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
              event.preventDefault();
              const box = event.currentTarget.getBoundingClientRect();
              ruleMenu(index, rule, box.left + 16, box.top + 24);
            }
          }}
        >
          <legend className="visually-hidden">
            {t('canvas.ruleNumber', { number: index + 1 })}
          </legend>
          {rule.field === 'expression' ? (
            <ExpressionRuleField
              key={`expression-${String(index)}`}
              expression={rule.read.expression}
              choices={choices}
              nameOf={nameOf}
              whip={whip}
              onChange={(expression) => {
                setRule(index, { field: 'expression', read: { expression } });
              }}
            />
          ) : (
            <RuleFields
              rule={rule}
              choices={choices}
              nameOf={nameOf}
              typeOf={typeOf}
              whip={whip}
              onChange={(next) => {
                setRule(index, next);
              }}
            />
          )}
          {condition.rules.length > 1 ? (
            <button
              className="danger"
              type="button"
              onClick={() => {
                removeRule(index);
              }}
            >
              <Trash2 className="icon" aria-hidden="true" />
              {t('canvas.removeRule')}
            </button>
          ) : null}
        </fieldset>
      ))}
      {condition.rules.length < CONDITION_RULES_MAX ? (
        <button
          type="button"
          onClick={() => {
            onChange({ ...condition, rules: [...condition.rules, startingRule()] });
          }}
        >
          <Plus className="icon" aria-hidden="true" />
          {t('canvas.addRule')}
        </button>
      ) : null}
      {menu === undefined ? null : (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          label={menu.label}
          items={menu.items}
          onClose={() => {
            setMenu(undefined);
          }}
        />
      )}
      {pickWhip.line}
    </div>
  );
}
