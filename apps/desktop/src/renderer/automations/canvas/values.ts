/**
 * Values a field can link to or read, and what a linked field resolves to while the flow is edited.
 * The run works values out in core with the same language; here only what is known before a run is
 * shown, and anything that depends on the run reads as worked out later.
 */
import {
  ExpressionError,
  buildGraph,
  endGuarantee,
  evaluateExpression,
  expressionsOf,
  findStepOutputReferences,
  fitsParameter,
  guarantees,
  isExpressionValue,
  isLoopType,
  loopChain,
  parseCached,
  reachableFrom,
  runtimeText,
  targetOf,
  targetsOf,
  typeOfExpression,
  typeOfParameter,
} from '@bildora/protocol';
import type {
  AutomationBlock,
  AutomationInputDeclaration,
  Guarantee,
  GraphConnection,
  LiteralValue,
  LoopValue,
  NameNode,
  ParameterKind,
  PathPick,
  RuntimeValue,
  ValueType,
} from '@bildora/protocol';
import { t } from '../../../shared/i18n/translate.js';
import type {
  OutputFieldView,
  OutputView,
  ParameterView,
  ProfileView,
  ToolView,
} from '../../../shared/ipc-contract.js';

/** An automation a Run automation block can call, as far as values need it. */
export interface CalledFlow {
  readonly id: string;
  readonly name: string;
  readonly blocks: readonly AutomationBlock[];
  readonly connections: readonly GraphConnection[];
}

/** What the canvas knows of a flow's blocks while it is edited. */
export interface ValueContext {
  readonly blocks: readonly AutomationBlock[];
  readonly connections: readonly GraphConnection[];
  readonly tools: readonly ToolView[];
  /** The profile each block uses, by block id, once it has been read. */
  readonly profiles: ReadonlyMap<string, ProfileView>;
  /** The automations of the Workspace, whose outputs Run automation blocks hand back. */
  readonly automations?: readonly CalledFlow[];
}

/**
 * The loops a value of `blockId` is read inside: those around the block, and for a While,
 * the loop itself too, since its condition reads what the previous round left.
 */
export function readerLoops(blocks: readonly AutomationBlock[], blockId: string): string[] {
  const block = blocks.find(({ id }) => id === blockId);
  const around = loopChain(blocks, blockId);
  return block?.type === 'while' ? [blockId, ...around] : around;
}

/** What a loop's item, position or folder is. */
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

/** Whether a block is a For through the rows of a CSV result. */
export function throughRows(block: AutomationBlock | undefined): boolean {
  return block?.type === 'for' && block.items.kind === 'rows';
}

/** The columns of the CSV result a For goes through, when its rows name one. */
export function rowColumnsOf(
  context: ValueContext,
  loop: AutomationBlock | undefined,
): readonly OutputFieldView[] | undefined {
  if (loop?.type !== 'for' || loop.items.kind !== 'rows') return undefined;
  const [target] = targetsOf(loop.items.rows.expression);
  if (target?.target.kind !== 'output' || target.target.field !== undefined) return undefined;
  const { block, output } = target.target;
  return toolOfBlock(context, block)?.outputDetails?.find(({ name }) => name === output)?.columns;
}

/**
 * What a loop's round holds, and for a loop through rows, a column of its row. Undefined when the
 * name reads nothing there: a row as a whole, or a column it does not have.
 */
function roundType(
  context: ValueContext,
  loop: AutomationBlock | undefined,
  value: LoopValue,
  column: string | undefined,
): ValueType | undefined {
  const throughRows = loop?.type === 'for' && loop.items.kind === 'rows' && value === 'item';
  if (!throughRows) return column === undefined ? loopValueType(loop, value) : undefined;
  const found = rowColumnsOf(context, loop)?.find(({ name }) => name === column);
  return found === undefined ? undefined : FIELD_TYPES[found.type];
}

/**
 * Whether a block's outputs can be read from inside `loops`, and as one value or as a list with
 * one per round: a block inside loops that are not around the reader is read after them, as a list,
 * once the outermost of those loops runs on every path.
 */
function readableAs(
  blocks: readonly AutomationBlock[],
  certain: Guarantee,
  source: string,
  loops: readonly string[],
): 'one' | 'list' | undefined {
  const between = loopChain(blocks, source).filter((loop) => !loops.includes(loop));
  const outermost = between.at(-1);
  if (outermost === undefined) return certain.completed.has(source) ? 'one' : undefined;
  return certain.ran.has(outermost) ? 'list' : undefined;
}

/** The outputs of a called automation that a caller can read: those of blocks that always finish. */
function calledOutputs(
  context: ValueContext,
  called: CalledFlow,
): readonly { readonly block: string; readonly output: string; readonly type: ValueType }[] {
  const end = endGuarantee(called, undefined);
  return called.blocks.flatMap((block) => {
    if (block.type !== 'run') return [];
    const each = readableAs(called.blocks, end, block.id, []);
    if (each === undefined) return [];
    const tool = context.tools.find(({ id }) => id === block.tool);
    // Read through a call by name only, so a count of rows, which is worked out, is left out.
    return (tool?.outputDetails ?? []).flatMap((output) =>
      readsOfOutput(output, output.name)
        .filter(({ expression }) => !expression.startsWith('length('))
        .map(({ expression, type }) => ({
          block: block.id,
          output: expression,
          type: each === 'list' ? ('list' as const) : type,
        })),
    );
  });
}

export function toolOfBlock(context: ValueContext, blockId: string): ToolView | undefined {
  const block = context.blocks.find(({ id }) => id === blockId);
  return block?.type === 'run' ? context.tools.find(({ id }) => id === block.tool) : undefined;
}

/** The parameters a block can be linked to: those of its tool that are not secret. */
export function linkableParameters(
  context: ValueContext,
  blockId: string,
): readonly ParameterView[] {
  return (toolOfBlock(context, blockId)?.parameters ?? []).filter(
    ({ secret, offer }) => secret !== true && offer !== false,
  );
}

export function inputsOfFlow(
  blocks: readonly AutomationBlock[],
): readonly AutomationInputDeclaration[] {
  const start = blocks.find(({ type }) => type === 'start');
  return start?.type === 'start' ? (start.inputs ?? []) : [];
}

/** What a resolved field shows under its link. */
export type ShownValue =
  /** Known now, from what blocks are set to and from input defaults. */
  | { readonly kind: 'value'; readonly text: string; readonly value: RuntimeValue }
  /** Known only when the flow runs: an output, the run's folder, or an input with no default. */
  | { readonly kind: 'later' }
  /** It cannot be worked out, which a problem of the flow explains. */
  | { readonly kind: 'unknown' };

/** Thrown inside evaluation for a name whose value only a run knows. */
class Later extends Error {}

/**
 * Works out what an expression of a block gives as the flow stands: links follow what blocks are
 * set to, their profile, then the default, and inputs give their default.
 */
export function shownValue(context: ValueContext, expression: string): ShownValue {
  const following = new Set<string>();
  const unknown = (name: NameNode) => new ExpressionError('value', 'unknown', name.span);
  const work = (text: string): RuntimeValue => {
    const tree = parseCached(text);
    if (tree instanceof ExpressionError) throw tree;
    return evaluateExpression(tree, names);
  };
  const names = {
    valueOf(name: NameNode): RuntimeValue {
      const target = targetOf(name);
      switch (target.kind) {
        case 'link': {
          const linked = context.blocks.find(({ id }) => id === target.block);
          if (linked !== undefined && isLoopType(linked.type)) throw new Later();
          const parameter = linkableParameters(context, target.block).find(
            ({ name: candidate }) => candidate === target.parameter,
          );
          if (parameter === undefined) throw unknown(name);
          const block = context.blocks.find(({ id }) => id === target.block);
          const own = block?.type === 'run' ? block.values?.[parameter.name] : undefined;
          if (isExpressionValue(own)) {
            const key = `${target.block}.${target.parameter}`;
            if (following.has(key)) throw unknown(name);
            following.add(key);
            const value = work(own.expression);
            following.delete(key);
            return value;
          }
          const value =
            own ?? context.profiles.get(target.block)?.values[parameter.name] ?? parameter.default;
          if (value === undefined) throw unknown(name);
          return value;
        }
        case 'input': {
          const input = inputsOfFlow(context.blocks).find(({ name: n }) => n === target.name);
          if (input === undefined) throw unknown(name);
          if (input.default === undefined) throw new Later();
          return input.default;
        }
        default:
          throw new Later();
      }
    },
  };
  try {
    const value = work(expression);
    return { kind: 'value', text: runtimeText(value), value };
  } catch (error) {
    if (error instanceof Later) return { kind: 'later' };
    if (error instanceof ExpressionError) return { kind: 'unknown' };
    throw error;
  }
}

/** A value a field or a rule can read, as a list offers it. */
export interface ValueChoice {
  /** What the list groups it under. */
  readonly group: 'run' | 'input' | 'loop' | 'result' | 'setting';
  /** The block it comes from, for results and settings. */
  readonly block?: string;
  /** Its own name, such as a parameter's label or `result › count`. */
  readonly label: string;
  /** What goes after `=`, such as `convert.file`. */
  readonly expression: string;
  readonly type: ValueType;
  /** For a path, whether it names a file or a folder, when the flow tells. */
  readonly pick?: PathPick;
  /** For a field of a JSON output, the field's own name, shown under its output. */
  readonly field?: string;
  /** For a rule, that it reads how the block ended or the exit code it left. */
  readonly reads?: 'result' | 'exit-code';
  /** Set on a CSV result itself, read once, whose rows a For can go through. */
  readonly rows?: true;
  /** Whether it fits where it would go. A value that does not fit is offered disabled. */
  readonly fits: boolean;
}

/** The kind a list shows beside a value, such as `whole number`, `folder` or `outcome`. */
export function choiceKind(choice: ValueChoice): string {
  if (choice.reads === 'result') return t('canvas.valueType.outcome');
  return t(`canvas.valueType.${choice.pick ?? choice.type}`);
}

const FIELD_TYPES: Readonly<Record<OutputFieldView['type'], ValueType>> = {
  string: 'text',
  path: 'path',
  integer: 'integer',
  number: 'number',
  boolean: 'boolean',
  list: 'list',
};

/** One value later blocks can read of an output. */
interface OutputRead {
  readonly label: string;
  readonly expression: string;
  readonly type: ValueType;
  /** For a value inside the output, its own name, shown under the output. */
  readonly field?: string;
  /** Set when the output names a folder. */
  readonly pick?: PathPick;
  /** Set on a CSV output itself, which a For can go through. */
  readonly rows?: true;
}

/**
 * What later blocks can read of an output, in the order the menu shows it: the output itself, the
 * number of rows of a CSV, then each field, column, key or console value that is not secret.
 */
function readsOfOutput(output: OutputView, base: string): OutputRead[] {
  const fields = (output.fields ?? []).filter(({ secret }) => secret !== true);
  const [firstColumn] = fields;
  const rowCount = t('canvas.rowCount');
  const isCsv = output.columns !== undefined;
  return [
    ...(output.type === undefined
      ? []
      : [
          {
            label: output.name,
            expression: base,
            type: output.type,
            ...(output.pick === undefined ? {} : { pick: output.pick }),
            ...(isCsv ? { rows: true as const } : {}),
          },
        ]),
    ...(isCsv && firstColumn !== undefined
      ? [
          {
            label: `${output.name} › ${rowCount}`,
            expression: `length(${base}.${firstColumn.name})`,
            type: 'integer' as const,
            field: rowCount,
          },
        ]
      : []),
    ...fields.map((field) => ({
      label: `${output.name} › ${field.name}`,
      expression: `${base}.${field.name}`,
      type: FIELD_TYPES[field.type],
      field: field.name,
    })),
  ];
}

/** A path names a file unless it says otherwise, as Browse does. */
function pathPick(type: ValueType, pick: PathPick | undefined): { pick?: PathPick } {
  return type === 'path' ? { pick: pick ?? 'file' } : {};
}

/**
 * Whether a value fits a parameter: by type, and for paths also as a file or a folder, when both
 * sides say which. A path from a JSON output does not say, so it fits either.
 */
export function choiceFits(choice: ValueChoice, parameter: ParameterView): boolean {
  if (!fitsParameter(choice.type, parameter.type)) return false;
  if (choice.type !== 'path' || parameter.type !== 'path' || choice.pick === undefined) return true;
  return choice.pick === (parameter.pick ?? 'file');
}

/**
 * Everything a value of `blockId` can read: the automation's inputs, results of blocks that finish
 * on every path into it, and the settings of any other block. `fits` says whether each fits a
 * parameter of kind `wanted`; without one, every value fits.
 */
export function valueChoices(
  context: ValueContext,
  blockId: string,
  wanted?: ParameterKind,
): readonly ValueChoice[] {
  const fits = (type: ValueType): boolean => wanted === undefined || fitsParameter(type, wanted);
  const inputs = inputsOfFlow(context.blocks).map((input): ValueChoice => {
    const type = typeOfParameter(input.type);
    return {
      group: 'input',
      label: input.label ?? input.name,
      expression: `inputs.${input.name}`,
      type,
      ...pathPick(type, input.type === 'path' ? input.pick : undefined),
      fits: fits(type),
    };
  });
  const own = context.blocks.find(({ id }) => id === blockId);
  // A While's condition reads what each round left, as at the end of its body.
  const certain =
    own?.type === 'while'
      ? endGuarantee(context, blockId)
      : (guarantees(context).get(blockId) ?? { completed: new Set(), ran: new Set() });
  const loops = readerLoops(context.blocks, blockId);
  const byId = new Map(context.blocks.map((block) => [block.id, block]));
  // The nearest loop reads as `loop`, and the others around it by their names.
  const loopValues = loops.flatMap((loop, depth): ValueChoice[] => {
    const prefix = depth === 0 ? 'loop' : loop;
    // A loop through rows offers each column of its row in place of the row as a whole.
    const columns = rowColumnsOf(context, byId.get(loop));
    const ofRow = (columns ?? []).map((column): ValueChoice => {
      const type = FIELD_TYPES[column.type];
      return {
        group: 'loop',
        block: loop,
        label: `${t('canvas.loopValue.item')} › ${column.name}`,
        expression: `${prefix}.item.${column.name}`,
        type,
        field: column.name,
        ...pathPick(type, undefined),
        fits: fits(type),
      };
    });
    const values = (['item', 'index', 'folder'] as const).flatMap((value): ValueChoice[] => {
      if (value === 'item' && throughRows(byId.get(loop))) return ofRow;
      const type = loopValueType(byId.get(loop), value);
      return [
        {
          group: 'loop',
          block: loop,
          label: t(`canvas.loopValue.${value}`),
          expression: `${prefix}.${value}`,
          type,
          // A folder loop goes through files, in the round's folder.
          ...pathPick(type, value === 'folder' ? 'folder' : 'file'),
          fits: fits(type),
        },
      ];
    });
    return values;
  });
  /** A result, read as a list after the loops it repeats in. */
  const result = (
    block: string,
    label: string,
    expression: string,
    type: ValueType,
    each: 'one' | 'list',
    field?: string,
  ): ValueChoice => {
    const read = each === 'list' ? 'list' : type;
    return {
      group: 'result',
      block,
      label: each === 'list' ? t('canvas.eachRound', { label }) : label,
      expression,
      type: read,
      ...(field === undefined
        ? {}
        : { field: each === 'list' ? t('canvas.eachRound', { label: field }) : field }),
      fits: fits(read),
    };
  };
  const results = context.blocks.flatMap((block): ValueChoice[] => {
    if (block.id === blockId) return [];
    const each = readableAs(context.blocks, certain, block.id, loops);
    if (each === undefined) return [];
    if (isLoopType(block.type)) {
      return [
        result(
          block.id,
          t('canvas.loopRounds'),
          `steps.${block.id}.outputs.rounds`,
          'integer',
          each,
        ),
      ];
    }
    if (block.type === 'run-automation') {
      const called = context.automations?.find(({ id }) => id === block.automation);
      if (called === undefined) return [];
      return calledOutputs(context, called).map(({ block: inner, output, type }) => {
        const [name = output, field] = output.split('.');
        return result(
          block.id,
          `${inner} › ${name}${field === undefined ? '' : ` › ${field}`}`,
          `steps.${block.id}.${inner}.outputs.${output}`,
          type,
          each,
        );
      });
    }
    if (block.type !== 'run') return [];
    const tool = toolOfBlock(context, block.id);
    return (tool?.outputDetails ?? []).flatMap((output) =>
      readsOfOutput(output, `steps.${block.id}.outputs.${output.name}`).map((read) => {
        const choice = result(block.id, read.label, read.expression, read.type, each, read.field);
        // A folder, or rows to go through, only when there is one, not one per round.
        if (each === 'list') return choice;
        return {
          ...choice,
          ...(read.pick === undefined ? {} : { pick: read.pick }),
          ...(read.rows === undefined ? {} : { rows: read.rows }),
        };
      }),
    );
  });
  const settings = context.blocks.flatMap((block): ValueChoice[] =>
    block.type !== 'run' || block.id === blockId
      ? []
      : linkableParameters(context, block.id).map((parameter) => {
          const type = typeOfParameter(parameter.type);
          return {
            group: 'setting',
            block: block.id,
            label: parameter.label,
            expression: `${block.id}.${parameter.name}`,
            type,
            ...pathPick(type, parameter.pick),
            fits: fits(type),
          };
        }),
  );
  const folder: ValueChoice = {
    group: 'run',
    label: t('automation.runFolder'),
    expression: 'run.folder',
    type: 'path',
    pick: 'folder',
    fits: fits('path'),
  };
  return [folder, ...inputs, ...loopValues, ...results, ...settings];
}

/**
 * What a rule of an If or a Switch in `blockId` can read: the values of `valueChoices`, with settings
 * only of blocks that come before it, and for each block before it how it ended and, for a run block
 * that runs on every path into it, its exit code. Those two come first among a block's results.
 */
export function ruleChoices(context: ValueContext, blockId: string): readonly ValueChoice[] {
  const graph = buildGraph(context);
  const certain = guarantees(context).get(blockId) ?? { completed: new Set(), ran: new Set() };
  const before = new Set([
    ...certain.ran,
    ...certain.completed,
    ...context.blocks
      .filter(({ id }) => id !== blockId && reachableFrom(graph, id).has(blockId))
      .map(({ id }) => id),
  ]);
  const loops = readerLoops(context.blocks, blockId);
  const outcomes = context.blocks.flatMap((block): ValueChoice[] => {
    if (block.type === 'start' || block.id === blockId || !before.has(block.id)) return [];
    // How a block ended is one value, so it cannot come from another loop's rounds.
    if (loopChain(context.blocks, block.id).some((loop) => !loops.includes(loop))) return [];
    const result: ValueChoice = {
      group: 'result',
      block: block.id,
      label: t('canvas.choiceResult'),
      expression: `steps.${block.id}.result`,
      type: 'text',
      reads: 'result',
      fits: true,
    };
    if (block.type !== 'run' || !certain.ran.has(block.id)) return [result];
    return [
      result,
      {
        group: 'result',
        block: block.id,
        label: t('canvas.choiceExitCode'),
        expression: `steps.${block.id}.exitCode`,
        type: 'integer',
        reads: 'exit-code',
        fits: true,
      },
    ];
  });
  const values = valueChoices(context, blockId).filter(
    (choice) =>
      choice.group !== 'setting' || (choice.block !== undefined && before.has(choice.block)),
  );
  return [...outcomes, ...values];
}

/**
 * The type an expression gives, as far as the flow being edited tells, or undefined when it cannot
 * be worked out, which a problem of the flow then explains.
 */
export function expressionType(
  context: ValueContext,
  expression: string,
  reader?: string,
): ValueType | undefined {
  const loops = reader === undefined ? [] : readerLoops(context.blocks, reader);
  const tree = parseCached(expression);
  if (tree instanceof ExpressionError) return undefined;
  const unknown = (name: NameNode) => new ExpressionError('name', 'unknown', name.span);
  try {
    return typeOfExpression(tree, {
      typeOf(name: NameNode): ValueType {
        const target = targetOf(name);
        switch (target.kind) {
          case 'link': {
            const linked = context.blocks.find(({ id }) => id === target.block);
            if (linked !== undefined && isLoopType(linked.type)) {
              if (!loops.includes(linked.id)) throw unknown(name);
              const value = target.parameter;
              if (value !== 'item' && value !== 'index' && value !== 'folder') throw unknown(name);
              const type = roundType(context, linked, value, target.column);
              if (type === undefined) throw unknown(name);
              return type;
            }
            if (target.column !== undefined) throw unknown(name);
            const parameter = linkableParameters(context, target.block).find(
              ({ name: candidate }) => candidate === target.parameter,
            );
            if (parameter === undefined) throw unknown(name);
            return typeOfParameter(parameter.type);
          }
          case 'input': {
            const input = inputsOfFlow(context.blocks).find(({ name: n }) => n === target.name);
            if (input === undefined) throw unknown(name);
            return typeOfParameter(input.type);
          }
          case 'output': {
            const source = context.blocks.find(({ id }) => id === target.block);
            const asList = (type: ValueType): ValueType =>
              loopChain(context.blocks, target.block).some((loop) => !loops.includes(loop))
                ? 'list'
                : type;
            if (source !== undefined && isLoopType(source.type)) {
              if (target.output !== 'rounds') throw unknown(name);
              return asList('integer');
            }
            if (source?.type === 'run-automation') {
              const called = context.automations?.find(({ id }) => id === source.automation);
              const [inner] = target.inner ?? [];
              const key =
                target.field === undefined ? target.output : `${target.output}.${target.field}`;
              const found =
                called === undefined
                  ? undefined
                  : calledOutputs(context, called).find(
                      (item) => item.block === inner && item.output === key,
                    );
              if (found === undefined) throw unknown(name);
              return asList(found.type);
            }
            const output = toolOfBlock(context, target.block)?.outputDetails?.find(
              ({ name: n }) => n === target.output,
            );
            if (output === undefined) throw unknown(name);
            if (target.field === undefined) {
              if (output.type === undefined) throw unknown(name);
              return asList(output.type);
            }
            const field = output.fields?.find(({ name: n }) => n === target.field);
            if (field === undefined) throw unknown(name);
            return asList(FIELD_TYPES[field.type]);
          }
          case 'result':
            if (!context.blocks.some(({ id }) => id === target.block)) throw unknown(name);
            return 'text';
          case 'exit-code':
            if (!context.blocks.some(({ id, type }) => id === target.block && type === 'run')) {
              throw unknown(name);
            }
            return 'integer';
          case 'loop': {
            const [nearest] = loops;
            if (nearest === undefined) throw unknown(name);
            const type = roundType(
              context,
              context.blocks.find(({ id }) => id === nearest),
              target.value,
              target.column,
            );
            if (type === undefined) throw unknown(name);
            return type;
          }
          default:
            return 'path';
        }
      },
    });
  } catch (error) {
    if (error instanceof ExpressionError) return undefined;
    throw error;
  }
}

/**
 * How many other blocks use values of each block, by block id: links to its settings, and reads
 * of its results, also as `{{steps.<id>.outputs…}}` in text. Ctrl+F on `<id>.` finds the same
 * blocks.
 */
export function usedByCounts(blocks: readonly AutomationBlock[]): ReadonlyMap<string, number> {
  return new Map([...usersOf(blocks)].map(([id, set]) => [id, set.size]));
}

/** Which other blocks use values of each block, by block id, as `usedByCounts` counts them. */
export function usersOf(
  blocks: readonly AutomationBlock[],
): ReadonlyMap<string, ReadonlySet<string>> {
  const users = new Map<string, Set<string>>();
  const use = (target: string, user: string): void => {
    if (target === user) return;
    const set = users.get(target) ?? new Set<string>();
    set.add(user);
    users.set(target, set);
  };
  for (const placed of expressionsOf(blocks)) {
    for (const { target } of targetsOf(placed.expression)) {
      if (target.kind === 'link' || target.kind === 'output') use(target.block, placed.block);
    }
  }
  for (const block of blocks) {
    if (block.type !== 'run') continue;
    for (const value of Object.values(block.values ?? {})) {
      if (typeof value !== 'string') continue;
      for (const reference of findStepOutputReferences(value)) use(reference.step, block.id);
    }
  }
  return users;
}

/** A value a block offers to the blocks after it, as its Data tab lists it. */
export interface SharedValue {
  readonly label: string;
  readonly expression: string;
  readonly type: ValueType;
}

/**
 * What other blocks can read from `blockId`: Start's inputs, and a tool block's results and
 * settings. Other kinds share nothing.
 */
export function sharedValues(context: ValueContext, blockId: string): readonly SharedValue[] {
  const block = context.blocks.find(({ id }) => id === blockId);
  if (block?.type === 'start') {
    return inputsOfFlow(context.blocks).map((input) => ({
      label: input.label ?? input.name,
      expression: `inputs.${input.name}`,
      type: typeOfParameter(input.type),
    }));
  }
  if (block !== undefined && isLoopType(block.type)) {
    return [
      {
        label: t('canvas.loopRounds'),
        expression: `steps.${blockId}.outputs.rounds`,
        type: 'integer',
      },
    ];
  }
  if (block?.type === 'run-automation') {
    const called = context.automations?.find(({ id }) => id === block.automation);
    return called === undefined
      ? []
      : calledOutputs(context, called).map(({ block: inner, output, type }) => ({
          label: `${inner} › ${output.replace('.', ' › ')}`,
          expression: `steps.${blockId}.${inner}.outputs.${output}`,
          type,
        }));
  }
  if (block?.type !== 'run') return [];
  const results = (toolOfBlock(context, blockId)?.outputDetails ?? []).flatMap((output) =>
    readsOfOutput(output, `steps.${blockId}.outputs.${output.name}`).map(
      ({ label, expression, type }) => ({ label, expression, type }),
    ),
  );
  const settings = linkableParameters(context, blockId).map((parameter) => ({
    label: parameter.label,
    expression: `${blockId}.${parameter.name}`,
    type: typeOfParameter(parameter.type),
  }));
  return [...results, ...settings];
}

/** A plain value written as an expression, so that a person can go on from it. */
export function asExpression(value: LiteralValue | undefined): string {
  if (value === undefined || value === '') return '';
  if (typeof value === 'string') return JSON.stringify(value);
  return String(value);
}

/**
 * What a field keeps when its link is removed: the value it resolved to, as the parameter takes
 * it, or nothing when the value is only known when the flow runs.
 */
export function unlinkedValue(shown: ShownValue, kind: ParameterKind): LiteralValue | undefined {
  if (shown.kind !== 'value') return undefined;
  const { value } = shown;
  switch (kind) {
    case 'integer':
    case 'number':
      return typeof value === 'number' ? value : undefined;
    case 'boolean':
      return typeof value === 'boolean' ? value : undefined;
    default:
      return runtimeText(value);
  }
}
