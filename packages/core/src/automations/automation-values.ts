/**
 * Values a block works out from others: links to what another block is set to, inputs of the
 * automation, outputs of earlier blocks, rounds of the loops around it, and expressions over them.
 * The same rules check a flow before it runs and work its values out while it runs.
 */
import { existsSync } from 'node:fs';
import {
  ExpressionError,
  endGuarantee,
  evaluateExpression,
  fitsParameter,
  isExpressionValue,
  isLoopType,
  outputOwnType,
  outputParts,
  isLoopValue,
  linkCycles,
  loopChain,
  namesOf,
  parseCached,
  targetOf,
  toParameterValue,
  typeOfExpression,
  typeOfParameter,
  typeWord,
} from '@bildora/protocol';
import type {
  Automation,
  AutomationBlock,
  AutomationProblemCode,
  AutomationProblemParams,
  Guarantee,
  LiteralValue,
  LoopValue,
  NameNode,
  NameTarget,
  ParameterKind,
  RuntimeValue,
  Span,
  ToolCsvColumn,
  ToolOutputFieldType,
  ToolParameter,
  ValueType,
} from '@bildora/protocol';
import { isSecretParameter } from '../profiles/profile-store.js';
import type { Profile } from '../profiles/profile-store.js';
import type { RegisteredTool } from '../registry/tool-registry.js';

/** A problem found inside one block, which the caller files under that block. */
export interface Found {
  readonly code: AutomationProblemCode;
  readonly params: AutomationProblemParams;
}

export const found = (
  code: AutomationProblemCode,
  params: AutomationProblemParams = {},
): Found => ({
  code,
  params,
});

/** What is known of the blocks of an automation: their tools and profiles, by block id. */
export interface ValueContext {
  readonly automation: Automation;
  readonly tools: ReadonlyMap<string, RegisteredTool>;
  readonly profiles: ReadonlyMap<string, Profile>;
  /** What is known of the automation each Run automation block calls, by block id. */
  readonly calls?: ReadonlyMap<string, ValueContext>;
}

/** Where an expression is read from: its block, and the loops around it, nearest first. */
export interface Reader {
  readonly block: string;
  readonly loops: readonly string[];
}

/** The reader for an expression held by `block`, which sits inside the loops around it. */
export function readerOf(automation: Automation, block: string): Reader {
  return { block, loops: loopChain(automation.blocks, block) };
}

/**
 * The reader for the condition of a While, which is read before each round with what the previous
 * round left, so as if from inside the loop.
 */
export function insideLoop(automation: Automation, loop: string): Reader {
  return { block: loop, loops: [loop, ...loopChain(automation.blocks, loop)] };
}

/** What a parameter of a block is set to, before any expression is worked out. */
export type Configured =
  | { readonly kind: 'literal'; readonly value: LiteralValue }
  | { readonly kind: 'expression'; readonly text: string }
  /** Set in the block's profile as a secret, which nothing may read. */
  | { readonly kind: 'secret' };

export function parametersOf(tool: RegisteredTool | undefined): readonly ToolParameter[] {
  return tool?.manifest.level === 1 ? tool.manifest.parameters : [];
}

/** What a block is set to: its own value, then its profile's, then the parameter's default. */
export function configuredValue(
  context: ValueContext,
  blockId: string,
  parameter: ToolParameter,
): Configured | undefined {
  const block = context.automation.blocks.find(({ id }) => id === blockId);
  const own = block?.type === 'run' ? block.values?.[parameter.name] : undefined;
  if (isExpressionValue(own)) return { kind: 'expression', text: own.expression };
  if (own !== undefined) return { kind: 'literal', value: own };
  const profile = context.profiles.get(blockId);
  if (profile?.secrets.includes(parameter.name) === true) return { kind: 'secret' };
  const fromProfile = profile?.values[parameter.name];
  if (fromProfile !== undefined) return { kind: 'literal', value: fromProfile };
  return parameter.default === undefined
    ? undefined
    : { kind: 'literal', value: parameter.default };
}

/** A name that cannot be read, with the problem that says why. */
class NameProblem extends ExpressionError {
  readonly problem: Found | undefined;

  /** With no problem, another one already tells, such as the source block's missing tool. */
  constructor(problem: Found | undefined, span: Span) {
    super('name', problem?.code ?? 'already reported', span);
    this.problem = problem;
  }
}

const FIELD_TYPES: Record<ToolOutputFieldType, ValueType> = {
  string: 'text',
  path: 'path',
  integer: 'integer',
  number: 'number',
  boolean: 'boolean',
  list: 'list',
};

/** What a loop's round holds for the blocks inside it. */
export function loopValueType(loop: AutomationBlock | undefined, value: LoopValue): ValueType {
  if (value === 'index') return 'integer';
  if (value === 'folder') return 'path';
  if (loop?.type !== 'for') return 'integer';
  switch (loop.items.kind) {
    case 'list':
      return 'text';
    case 'folder':
      return 'path';
    case 'count':
      return 'integer';
    case 'rows':
      // A row as a whole reads as its text; its columns are read on their own.
      return 'text';
  }
}

/**
 * The loops around `source` that are not around the reader, outermost last. When there are any,
 * the reader is after them, and reads one value per round.
 */
export function loopsBetween(automation: Automation, source: string, reader: Reader): string[] {
  return loopChain(automation.blocks, source).filter((loop) => !reader.loops.includes(loop));
}

/**
 * The type of each name an expression in a block reads, checked against what the automation and
 * its tools declare. `certain` says which blocks complete on every path that reaches the block.
 */
function nameTypes(context: ValueContext, certain: Guarantee, label: string, reader: Reader) {
  const problem = (name: NameNode, code: AutomationProblemCode, params: AutomationProblemParams) =>
    new NameProblem(found(code, { label, ...params }), name.span);
  const silent = (name: NameNode) => new NameProblem(undefined, name.span);

  /**
   * The type of an output of `path[0]` in `at`, reading through the automations it calls for the
   * rest of `path`. `call` names the Run automation block of the first automation that leads there.
   */
  const outputType = (
    name: NameNode,
    at: ValueContext,
    known: Guarantee,
    from: Reader,
    path: readonly string[],
    output: string,
    field: string | undefined,
    call: string | undefined,
  ): ValueType => {
    const [id = '', ...inner] = path;
    const { automation, tools } = at;
    const source = automation.blocks.find((block) => block.id === id);
    if (source === undefined && call !== undefined) {
      throw problem(name, 'called-block-missing', { source: call, block: id });
    }
    const between = loopsBetween(automation, id, from);
    const outermost = between.at(-1);
    const isCertain = outermost === undefined ? known.completed.has(id) : known.ran.has(outermost);
    const params = { source: call ?? id, block: id, output, field: field ?? '' };
    const uncertain = () =>
      call === undefined
        ? problem(name, 'reference-not-certain', { source: outermost ?? id })
        : problem(name, 'called-not-certain', { source: call, block: outermost ?? id });
    const each = (type: ValueType): ValueType => (outermost === undefined ? type : 'list');

    if (source !== undefined && isLoopType(source.type)) {
      if (inner.length > 0 || output !== 'rounds' || field !== undefined) {
        throw problem(name, 'reference-output-unknown', params);
      }
      if (!isCertain) throw uncertain();
      return each('integer');
    }
    if (source?.type === 'run-automation') {
      const called = at.calls?.get(id);
      if (called === undefined) throw silent(name);
      if (inner.length === 0) throw problem(name, 'reference-output-unknown', params);
      if (!isCertain) throw uncertain();
      const end = endGuarantee(called.automation, undefined);
      return each(
        outputType(name, called, end, { block: '', loops: [] }, inner, output, field, call ?? id),
      );
    }
    if (source?.type !== 'run' || inner.length > 0) {
      throw problem(name, 'reference-not-run', { source: id });
    }
    const manifest = tools.get(source.id)?.manifest;
    if (manifest === undefined) throw silent(name);
    if (manifest.level === 0) throw problem(name, 'reference-level-0', { source: source.id });
    const declared = manifest.outputs.find(({ name: n }) => n === output);
    if (declared === undefined) throw problem(name, 'reference-output-unknown', params);
    if (!isCertain) throw uncertain();
    if (field === undefined) {
      // The output itself: a path, the file the tool wrote, or a parameter's value.
      const own = outputOwnType(declared, manifest.parameters);
      if (own === undefined) throw problem(name, 'output-needs-field', params);
      return each(own);
    }
    const part = outputParts(declared).find(({ name: n }) => n === field);
    if (part === undefined) throw problem(name, 'output-field-unknown', params);
    if (part.secret) throw problem(name, 'output-field-secret', params);
    return each(FIELD_TYPES[part.type]);
  };

  /** What a loop's round holds, and for a loop through rows, a column of its row. */
  const roundType = (
    name: NameNode,
    loop: AutomationBlock | undefined,
    value: LoopValue,
    column: string | undefined,
  ): ValueType => {
    const id = loop?.id ?? '';
    const throughRows = loop?.type === 'for' && loop.items.kind === 'rows' && value === 'item';
    if (!throughRows) {
      if (column !== undefined)
        throw problem(name, 'row-column-unknown', { loop: id, field: column });
      return loopValueType(loop, value);
    }
    if (column === undefined) throw problem(name, 'row-column-needed', { loop: id });
    // A For whose rows name no CSV result is reported on the For itself.
    const source = rowsSourceOf(context, loop);
    if (source === undefined) throw silent(name);
    const declared = source.columns.find(({ name: n }) => n === column);
    if (declared === undefined) {
      throw problem(name, 'row-column-unknown', { loop: id, field: column });
    }
    return FIELD_TYPES[declared.type];
  };

  const { automation, tools } = context;
  return {
    typeOf(name: NameNode): ValueType {
      const target = targetOf(name);
      switch (target.kind) {
        case 'link': {
          const source = automation.blocks.find(({ id }) => id === target.block);
          if (source === undefined) {
            throw problem(name, 'link-block-missing', { source: target.block });
          }
          if (isLoopType(source.type)) {
            // A loop around the block, read by its name.
            if (!reader.loops.includes(source.id)) {
              throw problem(name, 'loop-not-around', { source: source.id });
            }
            if (!isLoopValue(target.parameter)) {
              throw problem(name, 'loop-value-unknown', {
                source: source.id,
                field: target.parameter,
              });
            }
            return roundType(name, source, target.parameter, target.column);
          }
          if (target.column !== undefined) {
            throw problem(name, 'link-parameter-missing', {
              source: source.id,
              parameter: `${target.parameter}.${target.column}`,
            });
          }
          if (source.type !== 'run') throw problem(name, 'link-not-run', { source: source.id });
          const tool = tools.get(source.id);
          if (tool === undefined) throw silent(name);
          const parameter = parametersOf(tool).find(({ name: n }) => n === target.parameter);
          const params = { source: source.id, parameter: target.parameter };
          if (parameter === undefined) throw problem(name, 'link-parameter-missing', params);
          if (isSecretParameter(parameter)) throw problem(name, 'link-secret', params);
          if (parameter.offer === false) throw problem(name, 'link-not-offered', params);
          return typeOfParameter(parameter.type);
        }
        case 'input': {
          const start = automation.blocks.find(({ type }) => type === 'start');
          const input =
            start?.type === 'start'
              ? start.inputs?.find(({ name: n }) => n === target.name)
              : undefined;
          if (input === undefined) throw problem(name, 'input-unknown', { input: target.name });
          return typeOfParameter(input.type);
        }
        case 'output':
          return outputType(
            name,
            context,
            certain,
            reader,
            [target.block, ...(target.inner ?? [])],
            target.output,
            target.field,
            undefined,
          );
        case 'result':
          if (!automation.blocks.some(({ id }) => id === target.block)) {
            throw problem(name, 'link-block-missing', { source: target.block });
          }
          return 'text';
        case 'exit-code': {
          const source = automation.blocks.find(({ id }) => id === target.block);
          if (source === undefined) {
            throw problem(name, 'link-block-missing', { source: target.block });
          }
          if (source.type !== 'run')
            throw problem(name, 'exit-code-not-run', { source: source.id });
          // An exit code is one value, so it cannot come from another loop's rounds.
          if (loopsBetween(automation, source.id, reader).length > 0) {
            throw problem(name, 'rule-block-in-loop', { source: source.id });
          }
          // A disabled block is warned about instead.
          if (source.disabled !== true && !certain.ran.has(source.id)) {
            throw problem(name, 'exit-code-not-certain', {
              source: source.id,
              block: reader.block,
            });
          }
          return 'integer';
        }
        case 'loop': {
          const [nearest] = reader.loops;
          if (nearest === undefined) throw problem(name, 'loop-outside', {});
          return roundType(
            name,
            automation.blocks.find(({ id }) => id === nearest),
            target.value,
            target.column,
          );
        }
        case 'run-folder':
        case 'path-variable':
          return 'path';
      }
    },
  };
}

/** Whether a block is set to be passed through, so that it leaves nothing for later blocks. */
export function isDisabledBlock(automation: Automation, id: string): boolean {
  const block = automation.blocks.find((candidate) => candidate.id === id);
  return block !== undefined && 'disabled' in block && block.disabled === true;
}

const ERROR_CODES: Record<ExpressionError['code'], AutomationProblemCode> = {
  syntax: 'expression-syntax',
  name: 'expression-name',
  function: 'expression-function',
  type: 'expression-type',
  value: 'expression-type',
};

/**
 * Checks one expression of a block, and that it fits where it goes when `expected` says. `label`
 * names the field or rule for the problem. Returns the problems found and, if it could be worked
 * out, the expression's type.
 */
export function checkExpression(
  context: ValueContext,
  certain: Guarantee,
  text: string,
  label: string,
  reader: Reader,
  expected?: ParameterKind,
): { readonly problems: readonly Found[]; readonly type?: ValueType } {
  const tree = parseCached(text);
  if (tree instanceof ExpressionError) {
    return { problems: [found(ERROR_CODES[tree.code], { label, detail: tree.message })] };
  }
  // Outputs of a disabled block are warned about, whatever else the expression gets wrong.
  const disabled = new Set<string>();
  const disabledCodes = new Set<string>();
  for (const name of namesOf(tree)) {
    try {
      const target = targetOf(name);
      if (target.kind === 'output' && isDisabledBlock(context.automation, target.block)) {
        disabled.add(target.block);
      }
      if (target.kind === 'exit-code' && isDisabledBlock(context.automation, target.block)) {
        disabledCodes.add(target.block);
      }
    } catch {
      // A name with the wrong shape is reported below.
    }
  }
  const warnings = [
    ...[...disabled].map((source) => found('output-from-disabled', { label, source })),
    ...[...disabledCodes].map((source) => found('exit-code-from-disabled', { label, source })),
  ];
  let type: ValueType;
  try {
    type = typeOfExpression(tree, nameTypes(context, certain, label, reader));
  } catch (error) {
    if (error instanceof NameProblem) {
      return { problems: error.problem === undefined ? warnings : [error.problem, ...warnings] };
    }
    if (error instanceof ExpressionError) {
      return {
        problems: [found(ERROR_CODES[error.code], { label, detail: error.message }), ...warnings],
      };
    }
    throw error;
  }
  if (expected !== undefined && !fitsParameter(type, expected)) {
    const needed = typeWord(typeOfParameter(expected));
    return {
      problems: [
        found('expression-type', {
          label,
          detail: `it gives ${typeWord(type)}, and needs ${needed}`,
        }),
        ...warnings,
      ],
      type,
    };
  }
  return { problems: warnings, type };
}

/** Values linked to one another in a circle, each reported on the block where it starts. */
export function linkCycleProblems(
  context: ValueContext,
): readonly { readonly blockId: string; readonly problem: Found }[] {
  return linkCycles(context.automation.blocks).map((cycle) => {
    const [first = ''] = cycle;
    const [blockId = '', parameter = ''] = first.split('.');
    const label =
      parametersOf(context.tools.get(blockId)).find(({ name }) => name === parameter)?.label ??
      parameter;
    return {
      blockId,
      problem: found('link-cycle', { label, reference: [...cycle, first].join(' → ') }),
    };
  });
}

/** What a block left for later blocks to read, by output. */
export interface OutputValue {
  /**
   * A path or text, or for a JSON, CSV or `key=value` output the file it read. Empty for values
   * read from the console, which have no file.
   */
  readonly value: RuntimeValue;
  /**
   * The fields of a JSON output, secret ones included, which only history leaves out; the columns
   * of a CSV output, each a list of texts; the keys of a `key=value` output; the values read from
   * the console.
   */
  readonly fields?: ReadonlyMap<string, RuntimeValue>;
  /** The rows of a CSV output, each with its typed values by column, for a For to go through. */
  readonly rows?: readonly ReadonlyMap<string, RuntimeValue>[];
}

/** The round a loop is in, as the blocks inside it read it. */
export interface LoopRound {
  readonly loop: string;
  /** For a loop through rows, the row written as JSON, as history shows it. */
  readonly item: RuntimeValue;
  /** From 1. */
  readonly index: number;
  readonly folder: string;
  /** For a loop through the rows of a CSV, the round's row, its values by column. */
  readonly row?: ReadonlyMap<string, RuntimeValue>;
}

/** Whether a block is a For through the rows of a CSV result. */
export function throughRows(block: AutomationBlock | undefined): boolean {
  return block?.type === 'for' && block.items.kind === 'rows';
}

/** A row as one text, a JSON object, which history keeps as the round's item. */
export function rowText(row: ReadonlyMap<string, RuntimeValue>): string {
  return JSON.stringify(Object.fromEntries(row));
}

/** A row back from its text, or undefined when the text is not one. */
export function rowOfText(text: RuntimeValue): ReadonlyMap<string, RuntimeValue> | undefined {
  if (typeof text !== 'string') return undefined;
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined;
    return new Map(Object.entries(parsed as Record<string, RuntimeValue>));
  } catch {
    return undefined;
  }
}

/**
 * The CSV result a For goes through, when its rows name one as `steps.<block>.outputs.<result>`:
 * the block, the result and its columns.
 */
export function rowsSourceOf(
  context: ValueContext,
  loop: AutomationBlock | undefined,
):
  | { readonly block: string; readonly output: string; readonly columns: readonly ToolCsvColumn[] }
  | undefined {
  if (loop?.type !== 'for' || loop.items.kind !== 'rows') return undefined;
  const tree = parseCached(loop.items.rows.expression);
  if (tree instanceof ExpressionError || tree.kind !== 'name') return undefined;
  let target: NameTarget;
  try {
    target = targetOf(tree);
  } catch {
    return undefined;
  }
  if (target.kind !== 'output' || target.field !== undefined || target.inner !== undefined) {
    return undefined;
  }
  const manifest = context.tools.get(target.block)?.manifest;
  if (manifest?.level !== 1) return undefined;
  const declared = manifest.outputs.find(({ name }) => name === target.output);
  if (declared === undefined || !('csv' in declared)) return undefined;
  return { block: target.block, output: target.output, columns: declared.columns };
}

/** What a run knows when it works a value out. */
export interface RunValueContext extends ValueContext {
  readonly inputs: ReadonlyMap<string, LiteralValue>;
  /**
   * What a block left, read through the automations it calls for `inner`. Undefined when it left
   * nothing there.
   */
  readonly output: (
    block: string,
    output: string,
    field: string | undefined,
    inner: readonly string[],
  ) => RuntimeValue | undefined;
  /** How a block ended: `completed`, `failed`, or `skipped` when it did not run. */
  readonly result: (block: string) => string;
  /** The exit code a run block left, or undefined when it left none. */
  readonly exitCode: (block: string) => number | undefined;
  /**
   * What an output that is not there reads as, when it may be missing: for the check a While makes
   * before its first round, an empty value. Undefined makes it a missing reference.
   */
  readonly emptyOutput?: (name: NameNode) => RuntimeValue | undefined;
  /** The rounds of the loops around the block, nearest first. */
  readonly rounds: readonly LoopRound[];
  readonly runFolder: string;
  readonly pathVariables: ReadonlyMap<string, string>;
  /** Replaces `{{...}}` references in a text value, which linked text values hold too. */
  readonly expandText: (text: string, isPath: boolean) => string;
}

function valueError(message: string, span: Span): ExpressionError {
  return new ExpressionError('value', message, span);
}

/**
 * Works out an expression while a run goes on. Links are followed through chains of other links;
 * the check before the run has already refused circles and types that do not fit.
 */
export function evaluateInRun(context: RunValueContext, text: string): RuntimeValue {
  const following = new Set<string>();
  const evaluateText = (expression: string): RuntimeValue => {
    const tree = parseCached(expression);
    if (tree instanceof ExpressionError) throw tree;
    return evaluateExpression(tree, names);
  };
  const roundValue = (
    round: LoopRound,
    value: LoopValue,
    column: string | undefined,
    name: NameNode,
  ): RuntimeValue => {
    if (column === undefined) {
      return value === 'item' ? round.item : value === 'index' ? round.index : round.folder;
    }
    const found = round.row?.get(column);
    if (found === undefined) {
      throw valueError(
        `The row of round ${String(round.index)} has no column "${column}"`,
        name.span,
      );
    }
    return found;
  };
  const names = {
    fileExists: (path: string): boolean => existsSync(path),
    valueOf(name: NameNode): RuntimeValue {
      const target = targetOf(name);
      switch (target.kind) {
        case 'link': {
          const key = `${target.block}.${target.parameter}`;
          const round = context.rounds.find(({ loop }) => loop === target.block);
          if (round !== undefined && isLoopValue(target.parameter)) {
            return roundValue(round, target.parameter, target.column, name);
          }
          const parameter = parametersOf(context.tools.get(target.block)).find(
            ({ name: n }) => n === target.parameter,
          );
          if (
            parameter === undefined ||
            isSecretParameter(parameter) ||
            parameter.offer === false
          ) {
            throw valueError(`${key} cannot be read`, name.span);
          }
          const configured = configuredValue(context, target.block, parameter);
          if (configured === undefined) throw valueError(`${key} has no value`, name.span);
          if (configured.kind === 'secret') throw valueError(`${key} is secret`, name.span);
          if (configured.kind === 'literal') {
            const { value } = configured;
            const isText = parameter.type === 'string' || parameter.type === 'path';
            return isText && typeof value === 'string'
              ? context.expandText(value, parameter.type === 'path')
              : value;
          }
          if (following.has(key)) throw valueError(`${key} links back to itself`, name.span);
          following.add(key);
          const value = toParameterValue(evaluateText(configured.text), parameter.type, name.span);
          following.delete(key);
          return value;
        }
        case 'input': {
          const value = context.inputs.get(target.name);
          if (value === undefined) {
            throw valueError(`Input "${target.name}" has no value`, name.span);
          }
          return value;
        }
        case 'output': {
          const inner = target.inner ?? [];
          const value =
            context.output(target.block, target.output, target.field, inner) ??
            context.emptyOutput?.(name);
          if (value === undefined) {
            const what = [target.output, target.field].filter((part) => part !== undefined);
            const step = [target.block, ...inner].join('.');
            // A name error, as a missing reference is, rather than a value that went wrong.
            throw new ExpressionError(
              'name',
              `Step "${step}" did not produce output "${what.join('.')}"`,
              name.span,
            );
          }
          return value;
        }
        case 'result':
          return context.result(target.block);
        case 'exit-code': {
          const code = context.exitCode(target.block);
          if (code === undefined) {
            throw valueError(`Block "${target.block}" left no exit code to read`, name.span);
          }
          return code;
        }
        case 'loop': {
          const [round] = context.rounds;
          if (round === undefined) throw valueError('This block is not inside a loop', name.span);
          return roundValue(round, target.value, target.column, name);
        }
        case 'run-folder':
          return context.runFolder;
        case 'path-variable': {
          const value = context.pathVariables.get(target.name);
          if (value === undefined) {
            throw valueError(`Path variable "${target.name}" has no value here`, name.span);
          }
          return value;
        }
      }
    },
  };
  return evaluateText(text);
}

const EMPTY: Record<ValueType, RuntimeValue> = {
  text: '',
  path: '',
  integer: 0,
  number: 0,
  boolean: false,
  list: [],
};

/**
 * An empty value of the type a name reads, for a round that has not run yet, or undefined when the
 * name cannot be read at all.
 */
export function emptyValueOf(
  context: ValueContext,
  reader: Reader,
  name: NameNode,
): RuntimeValue | undefined {
  const every = new Set(context.automation.blocks.map(({ id }) => id));
  try {
    return EMPTY[nameTypes(context, { completed: every, ran: every }, '', reader).typeOf(name)];
  } catch {
    return undefined;
  }
}
