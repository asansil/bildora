import type { ToolOutput, ToolParameter } from '@bildora/protocol';
import { t } from '../../shared/i18n/translate.js';
import type { MessageKey } from '../../shared/i18n/translate.js';
import type { FormProblemView } from '../../shared/ipc-contract.js';
import type { FormDraft } from './form-draft.js';
import { dataFormat, resultKind } from './result-draft.js';
import type { DataFormat } from './result-draft.js';

/** The parts of the page a problem can be in. */
export type FormSection = 'identity' | 'parameters' | 'results' | 'answers';

/** A problem of the draft, worded for people, with the row and field it marks. */
export interface FormProblem {
  readonly section: FormSection;
  /** The parameter, result or answer it is in, by place. */
  readonly row?: number;
  /** The field it marks, as the section names it, such as `name`, `path` or `values`. */
  readonly field?: string;
  /** The value of a result's table it is about, by place. */
  readonly item?: number;
  /** The key of that value it marks, such as `name` or `after`. */
  readonly cell?: string;
  /** What the list at the top names it by: a field, a parameter, a result or an answer. */
  readonly where: string;
  readonly message: string;
}

type Path = readonly (string | number)[];

/** Where a problem sits on the page, before it is worded. */
interface Place {
  readonly section: FormSection;
  readonly row?: number;
  readonly field?: string;
  readonly item?: number;
  /** The key of the table cell, for a value of a result. */
  readonly cell?: string;
}

const IDENTITY_FIELDS: Readonly<Record<string, string>> = {
  name: 'name',
  category: 'category',
  description: 'description',
  interpreter: 'interpreter',
  id: 'id',
  version: 'version',
  leftoverProcesses: 'leftover',
  run: 'program',
};

const IDENTITY_LABELS: Readonly<Record<string, MessageKey>> = {
  name: 'form.name',
  category: 'form.category',
  description: 'form.description',
  interpreter: 'form.interpreter',
  id: 'formEditor.id',
  version: 'formEditor.version',
  leftover: 'formEditor.leftover',
  program: 'form.program',
};

/** The keys that name a result's file or folder. */
const RESULT_FILE_KEYS = new Set(['path', 'json', 'csv', 'keyValue']);
/** The keys that list a Data result's values. */
const RESULT_VALUE_KEYS = new Set(['fields', 'columns', 'keys', 'console']);

/** What one value of each format is called, alone and as a list. */
const PART_WORDS: Readonly<
  Record<
    DataFormat,
    { readonly one: MessageKey; readonly many: MessageKey; readonly title: MessageKey }
  >
> = {
  json: { one: 'formProblem.field', many: 'formProblem.fields', title: 'formProblem.fieldTitle' },
  csv: { one: 'formProblem.column', many: 'formProblem.columns', title: 'formProblem.columnTitle' },
  keyValue: { one: 'formProblem.key', many: 'formProblem.keys', title: 'formProblem.keyTitle' },
  console: {
    one: 'formProblem.value',
    many: 'formProblem.values',
    title: 'formProblem.valueTitle',
  },
};

function placeOf(path: Path): Place {
  const [section, row, key, item, cell] = path;
  if (section === 'parameters' && typeof row === 'number') {
    if (key === undefined) return { section: 'parameters', row, field: 'reach' };
    const field = key === 'stdin' ? 'reach' : String(key);
    return { section: 'parameters', row, field };
  }
  if (section === 'outputs' && typeof row === 'number') {
    const name = String(key ?? '');
    if (RESULT_FILE_KEYS.has(name)) return { section: 'results', row, field: 'path' };
    if (RESULT_VALUE_KEYS.has(name)) {
      return typeof item === 'number'
        ? {
            section: 'results',
            row,
            field: 'values',
            item,
            ...(cell === undefined ? {} : { cell: String(cell) }),
          }
        : { section: 'results', row, field: 'values' };
    }
    return { section: 'results', row, ...(key === undefined ? {} : { field: name }) };
  }
  if (section === 'stdin') {
    return typeof row === 'number'
      ? { section: 'answers', row, ...(key === undefined ? {} : { field: String(key) }) }
      : { section: 'answers' };
  }
  const field = IDENTITY_FIELDS[String(section)];
  return field === undefined ? { section: 'identity' } : { section: 'identity', field };
}

/** The rows a problem about a repeated name marks: each one after the first that has it. */
function repeatedRows(names: readonly string[], name: string): number[] {
  const rows = names.flatMap((item, index) => (item === name ? [index] : []));
  return rows.slice(1);
}

function parameterWhere(parameter: ToolParameter | undefined, row: number): string {
  return (
    parameter?.label || parameter?.name || t('formEditor.newParameter', { number: String(row + 1) })
  );
}

function resultWhere(output: ToolOutput | undefined, row: number): string {
  return t('formProblem.result', { name: output?.name || String(row + 1) });
}

function whereOf(place: Place, draft: FormDraft): string {
  const row = place.row ?? 0;
  switch (place.section) {
    case 'parameters':
      return parameterWhere(draft.parameters[row], row);
    case 'results':
      return resultWhere(draft.outputs[row], row);
    case 'answers':
      return place.row === undefined
        ? t('formEditor.answers')
        : t('formEditor.answerMenu', { number: String(row + 1) });
    case 'identity': {
      const label = place.field === undefined ? undefined : IDENTITY_LABELS[place.field];
      return label === undefined ? t('formEditor.identity') : t(label);
    }
  }
}

/** How a parameter is named in a message: by its label when the draft has it. */
function parameterName(draft: FormDraft, name: string): string {
  const parameter = draft.parameters.find((item) => item.name === name);
  return parameter?.label ? `"${parameter.label}"` : `"${name}"`;
}

/** The message for a value that has the wrong shape, worded for the field it is in. */
function shapeMessage(problem: FormProblemView, place: Place, draft: FormDraft): string {
  const { code } = problem;
  const field = place.field;
  const output = place.section === 'results' ? draft.outputs[place.row ?? 0] : undefined;
  const value = valueAt(draft, problem.path);
  const empty = value === undefined || value === '';

  if (place.section === 'identity') {
    if (field === 'name') return t('formProblem.toolName');
    if (field === 'program') return t('formProblem.program');
    if (field === 'id') return t('formProblem.id');
    if (field === 'version') return t('formProblem.version');
    if (field === 'interpreter') return t('formProblem.interpreter');
  }
  if (field === 'label') return t('formProblem.label');
  if (field === 'name' || place.cell === 'name') {
    return empty
      ? t('formProblem.nameEmpty', { example: place.item === undefined ? 'width' : 'count' })
      : t('formProblem.name');
  }
  if (field === 'flag') {
    if (code === 'missing') return t('formProblem.flagNeeded');
    return empty ? t('formProblem.flagEmpty') : t('formProblem.flag');
  }
  if (field === 'env') return empty ? t('formProblem.envEmpty') : t('formProblem.env');
  if (field === 'extensions') return t('formProblem.extensions');
  if (field === 'choices') return t('formProblem.choices');
  if (field === 'default' && code === 'not-a-whole-number') return t('formProblem.wholeNumber');
  if (field === 'default' && code === 'not-a-number') return t('formProblem.number');
  if (field === 'path' && output !== undefined) {
    const kind = resultKind(output);
    return t(
      kind === 'folder'
        ? 'formProblem.pathFolder'
        : kind === 'file'
          ? 'formProblem.pathFile'
          : 'formProblem.pathData',
    );
  }
  if (field === 'values' && place.item === undefined && output !== undefined) {
    const words = PART_WORDS[dataFormat(output) ?? 'json'];
    return code === 'too-big'
      ? t('formProblem.valuesMany', { parts: t(words.many) })
      : t('formProblem.valuesNone', { part: t(words.one) });
  }
  if (place.cell === 'after') return t('formProblem.after');
  if (field === 'timeout') {
    if (code === 'too-small') return t('formProblem.timeoutSmall');
    if (code === 'too-big') return t('formProblem.timeoutBig');
    return t('formProblem.timeoutWhole');
  }
  if (place.section === 'answers' && place.row === undefined) return t('formProblem.answersMany');
  if (code === 'empty') return t('formProblem.empty');
  if (code === 'too-big') return t('formProblem.tooLong');
  if (code === 'format') return t('formProblem.format');
  return t('formProblem.other', { path: problem.path.join('.') });
}

/** The message for a rule of the schema, by its code. */
function ruleMessage(problem: FormProblemView, place: Place, draft: FormDraft): string {
  const { name = '', value = '', reference = '', part = '' } = problem.params;
  const output = place.section === 'results' ? draft.outputs[place.row ?? 0] : undefined;
  switch (problem.code) {
    case 'parameter-duplicate':
      return t('formProblem.parameterDuplicate', { name });
    case 'output-duplicate':
      return t('formProblem.outputDuplicate', { name });
    case 'env-duplicate':
      return t('formProblem.envDuplicate', { name });
    case 'answer-reference-invalid':
      return t('formProblem.answerReference', { reference });
    case 'answer-unknown-parameter':
      return t('formProblem.answerUnknown', { name });
    case 'timeout-without-expect':
      return t('formProblem.timeoutWithoutExpect');
    case 'stdin-without-script':
      return t('formProblem.stdinWithoutScript');
    case 'stdin-without-answer':
      return t('formProblem.stdinWithoutAnswer');
    case 'stdin-with-flag':
    case 'flag-and-env':
      return t('formProblem.oneWay');
    case 'secret-default':
      return t('formProblem.secretDefault');
    case 'secret-offered':
      return t('formProblem.secretOffered');
    case 'default-not-a-choice':
      return t('formProblem.defaultNotAChoice', { value });
    case 'positional-order':
      return t('formProblem.positionalOrder');
    case 'folder-extensions':
      return t('formProblem.folderExtensions');
    case 'part-duplicate': {
      if (part === 'heading') return t('formProblem.headingDuplicate', { name });
      const words = PART_WORDS[(output && dataFormat(output)) ?? 'json'];
      return t('formProblem.partDuplicate', { parts: t(words.many), name });
    }
    case 'part-secret-type':
      return t('formProblem.partSecretType', { name });
    case 'heading-without-header':
      return t('formProblem.headingWithoutHeader');
    case 'param-output-unknown':
      return t('formProblem.paramOutputUnknown', { name });
    case 'param-output-secret':
      return t('formProblem.paramOutputSecret', { name: parameterName(draft, name) });
    case 'param-output-not-offered':
      return t('formProblem.paramOutputNotOffered', { name: parameterName(draft, name) });
    case 'path-unknown-parameter':
      return t('formProblem.pathUnknownParameter', { name });
    case 'path-secret-parameter':
      return t('formProblem.pathSecretParameter', { name: parameterName(draft, name) });
    default:
      return shapeMessage(problem, place, draft);
  }
}

function valueAt(draft: FormDraft, path: Path): unknown {
  let value: unknown = draft;
  for (const key of path) {
    if (value === null || typeof value !== 'object') return undefined;
    value = (value as Record<string | number, unknown>)[key];
  }
  return value;
}

/** Puts a value's number in front of a message about it, as the table shows it. */
function withItem(message: string, place: Place, draft: FormDraft): string {
  if (place.item === undefined) return message;
  const output = draft.outputs[place.row ?? 0];
  const words = PART_WORDS[(output && dataFormat(output)) ?? 'json'];
  return t('formProblem.item', {
    part: t(words.title),
    number: String(place.item + 1),
    message,
  });
}

/**
 * Words what the schema found in a draft for the editor: one problem per place it marks, in the
 * order of the page. A repeated name marks every row after the first that has it.
 */
export function formProblems(
  problems: readonly FormProblemView[],
  draft: FormDraft,
): FormProblem[] {
  const worded = problems.flatMap((problem): FormProblem[] => {
    const repeated =
      problem.code === 'parameter-duplicate'
        ? {
            section: 'parameters' as const,
            field: 'name',
            names: draft.parameters.map((p) => p.name),
          }
        : problem.code === 'env-duplicate'
          ? {
              section: 'parameters' as const,
              field: 'env',
              names: draft.parameters.map((p) => (p.env ?? '').toUpperCase()),
            }
          : problem.code === 'output-duplicate'
            ? {
                section: 'results' as const,
                field: 'name',
                names: draft.outputs.map((o) => o.name),
              }
            : undefined;
    if (repeated !== undefined) {
      const name = problem.params['name'] ?? '';
      return repeatedRows(repeated.names, name).map((row) => {
        const place: Place = { section: repeated.section, row, field: repeated.field };
        return {
          ...place,
          where: whereOf(place, draft),
          message: ruleMessage(problem, place, draft),
        };
      });
    }
    const place = placeOf(problem.path);
    return [
      {
        ...place,
        where: whereOf(place, draft),
        message: withItem(ruleMessage(problem, place, draft), place, draft),
      },
    ];
  });
  const order: readonly FormSection[] = ['identity', 'parameters', 'results', 'answers'];
  // Stable: problems of the same row keep the schema's order.
  return worded
    .map((problem, index) => ({ problem, index }))
    .sort(
      (a, b) =>
        order.indexOf(a.problem.section) - order.indexOf(b.problem.section) ||
        (a.problem.row ?? -1) - (b.problem.row ?? -1) ||
        a.index - b.index,
    )
    .map(({ problem }) => problem);
}

/** The problems of one row of a section, or of the section's own fields when `row` is left out. */
export function problemsIn(
  problems: readonly FormProblem[],
  section: FormSection,
  row?: number,
): FormProblem[] {
  return problems.filter((problem) => problem.section === section && problem.row === row);
}

/** The messages a field shows under it. */
export function fieldMessages(
  problems: readonly FormProblem[],
  field: string,
  item?: number,
): string[] {
  return problems
    .filter((problem) => problem.field === field && (item === undefined || problem.item === item))
    .map(({ message }) => message);
}

/** A request to show where a problem is, made each time the person picks it in the list. */
export interface Reveal {
  readonly problem: FormProblem;
  /** Tells two requests for the same problem apart, so picking it again shows it again. */
  readonly count: number;
}
