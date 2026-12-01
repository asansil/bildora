import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import { Trash2 } from 'lucide-react';
import { Notice } from '../shell/Notice.js';
import { CSV_SEPARATORS, OUTPUT_FIELD_TYPES, OUTPUT_VALUE_TYPES } from '@bildora/protocol';
import type { CsvSeparator, ToolOutput, ToolOutputFieldType } from '@bildora/protocol';
import { t } from '../../shared/i18n/translate.js';
import type { MessageKey } from '../../shared/i18n/translate.js';
import type { SampleView } from '../../shared/ipc-contract.js';
import { ReferenceField } from './ReferenceField.js';
import { FieldProblems, invalidProps } from './field-problems.js';
import { fieldMessages } from './form-problems.js';
import type { FormProblem } from './form-problems.js';
import { removed, replaced } from './parameter-draft.js';
import {
  DATA_FORMATS,
  RESULT_KINDS,
  dataFormat,
  newItem,
  resultItems,
  resultKind,
  resultPath,
  sampleCount,
  withCsvHeader,
  withCsvSeparator,
  withDataFormat,
  withItemField,
  withItems,
  withResultKind,
  withResultPath,
  withResultText,
  withSample,
} from './result-draft.js';
import type { DataFormat, ResultItem } from './result-draft.js';
import type { ReferenceChoice } from './value-references.js';

const api = window.bildora;

const KIND_TEXT: Record<(typeof RESULT_KINDS)[number], MessageKey> = {
  file: 'formEditor.kindFile',
  folder: 'formEditor.kindFolder',
  data: 'formEditor.kindDataPlain',
};

const FORMAT_TEXT: Record<DataFormat, MessageKey> = {
  json: 'formEditor.formatJson',
  csv: 'formEditor.formatCsv',
  keyValue: 'formEditor.formatKeyValueLong',
  console: 'formEditor.formatConsoleLong',
};

const ITEM_TYPE_TEXT: Record<ToolOutputFieldType, MessageKey> = {
  string: 'formEditor.typeText',
  path: 'formEditor.typePath',
  integer: 'formEditor.typeInteger',
  number: 'formEditor.typeNumber',
  boolean: 'formEditor.typeBoolean',
  list: 'formEditor.typeList',
};

const SEPARATOR_TEXT: Record<CsvSeparator, MessageKey> = {
  ',': 'formEditor.separatorComma',
  ';': 'formEditor.separatorSemicolon',
  '\t': 'formEditor.separatorTab',
  '|': 'formEditor.separatorBar',
};

/** The words each format gives its values, its table and its third column. */
const FORMAT_WORDS: Record<
  DataFormat,
  { readonly read: MessageKey; readonly add: MessageKey; readonly gets: MessageKey }
> = {
  json: { read: 'formEditor.fieldsRead', add: 'formEditor.addField', gets: 'formEditor.getsJson' },
  csv: { read: 'formEditor.columnsRead', add: 'formEditor.addColumn', gets: 'formEditor.getsCsv' },
  keyValue: {
    read: 'formEditor.keysRead',
    add: 'formEditor.addKey',
    gets: 'formEditor.getsKeyValue',
  },
  console: {
    read: 'formEditor.valuesRead',
    add: 'formEditor.addValue',
    gets: 'formEditor.getsConsole',
  },
};

interface ResultDetailsProps {
  readonly output: ToolOutput;
  /** What `{` offers in the path: the offered parameters and this computer's path variables. */
  readonly choices: readonly ReferenceChoice[];
  /** The problems of this result, shown under their fields. */
  readonly problems: readonly FormProblem[];
  readonly onChange: (output: ToolOutput) => void;
}

/** Everything a result says, in an opened row: what it is, where it is and the values it holds. */
export function ResultDetails({ output, choices, problems, onChange }: ResultDetailsProps) {
  const id = useId();
  const kind = resultKind(output);
  const format = dataFormat(output);
  const path = resultPath(output);
  const [sample, setSample] = useState<SampleView>();

  function field(key: string, label: string, control: ReactNode, hint?: string) {
    return (
      <div className="field" data-field={key}>
        <label className="field-label" htmlFor={`${id}-${key}`} id={`${id}-${key}-label`}>
          {label}
        </label>
        {control}
        <FieldProblems id={`${id}-${key}-problem`} messages={fieldMessages(problems, key)} />
        {hint === undefined ? null : (
          <span className="field-hint" id={`${id}-${key}-hint`}>
            {hint}
          </span>
        )}
      </div>
    );
  }

  /** What a control needs to be read as wrong while its field has problems. */
  function invalid(key: string, hint?: string) {
    return invalidProps(fieldMessages(problems, key), `${id}-${key}-problem`, hint);
  }

  async function fill(from: Exclude<DataFormat, 'console'>): Promise<void> {
    const read = await api.readSample(from);
    if (read === undefined) return;
    setSample(read);
    if ('items' in read) onChange(withSample(output, read.items));
  }

  const pathLabel =
    kind === 'file'
      ? t('formEditor.fileItWrites')
      : kind === 'folder'
        ? t('formEditor.folderItCreates')
        : t('formEditor.fileToRead');

  return (
    <div className="parameter-details">
      <div className="form-editor-pair">
        {field(
          'name',
          t('formEditor.name'),
          <input
            id={`${id}-name`}
            {...invalid('name')}
            className="mono"
            spellCheck={false}
            value={output.name}
            onChange={(event) => {
              onChange(withResultText(output, 'name', event.target.value));
            }}
          />,
        )}
        {field(
          'description',
          t('formEditor.description'),
          <input
            id={`${id}-description`}
            {...invalid('description')}
            value={output.description ?? ''}
            onChange={(event) => {
              onChange(withResultText(output, 'description', event.target.value));
            }}
          />,
        )}
      </div>

      {'param' in output ? (
        <div className="field" data-field="param">
          <Notice role="note">{t('formEditor.settingResult', { name: output.param })}</Notice>
          <FieldProblems id={`${id}-param-problem`} messages={fieldMessages(problems, 'param')} />
        </div>
      ) : null}

      <div className="field">
        <span className="field-label" id={`${id}-kind`}>
          {t('formEditor.itIs')}
        </span>
        <div className="segmented" role="group" aria-labelledby={`${id}-kind`}>
          {RESULT_KINDS.map((choice) => (
            <button
              key={choice}
              type="button"
              aria-pressed={kind === choice}
              onClick={() => {
                setSample(undefined);
                onChange(withResultKind(output, choice));
              }}
            >
              {t(KIND_TEXT[choice])}
            </button>
          ))}
        </div>
      </div>

      {format === undefined ? null : (
        <div className="form-editor-pair">
          {field(
            'format',
            t('formEditor.format'),
            <select
              id={`${id}-format`}
              value={format}
              onChange={(event) => {
                setSample(undefined);
                onChange(withDataFormat(output, event.target.value as DataFormat));
              }}
            >
              {DATA_FORMATS.map((choice) => (
                <option key={choice} value={choice}>
                  {t(FORMAT_TEXT[choice])}
                </option>
              ))}
            </select>,
          )}
          {'csv' in output
            ? field(
                'separator',
                t('formEditor.separator'),
                <select
                  id={`${id}-separator`}
                  value={output.separator ?? ''}
                  onChange={(event) => {
                    const value = event.target.value;
                    onChange(
                      withCsvSeparator(output, value === '' ? undefined : (value as CsvSeparator)),
                    );
                  }}
                >
                  <option value="">{t('formEditor.separatorFind')}</option>
                  {CSV_SEPARATORS.map((separator) => (
                    <option key={separator} value={separator}>
                      {t(SEPARATOR_TEXT[separator])}
                    </option>
                  ))}
                </select>,
              )
            : null}
        </div>
      )}

      {path === undefined
        ? null
        : field(
            'path',
            pathLabel,
            <ReferenceField
              id={`${id}-path`}
              labelledBy={`${id}-path-label`}
              invalid={fieldMessages(problems, 'path').length > 0}
              describedBy={invalid('path', `${id}-path-hint`)['aria-describedby']}
              value={path}
              choices={choices}
              onChange={(value) => {
                onChange(withResultPath(output, value));
              }}
            />,
            t('formEditor.resultPathHint', { brace: '{' }),
          )}

      {'csv' in output ? (
        <label className="field-check">
          <input
            type="checkbox"
            checked={output.header}
            onChange={(event) => {
              onChange(withCsvHeader(output, event.target.checked));
            }}
          />
          {t('formEditor.csvHeader')}
        </label>
      ) : null}

      {format === undefined ? (
        kind === 'setting' ? null : (
          <p className="field-hint">
            {t(kind === 'folder' ? 'formEditor.getsFolder' : 'formEditor.getsFile')}
          </p>
        )
      ) : (
        <ItemTable
          output={output}
          format={format}
          problems={problems}
          onChange={onChange}
          onFill={
            format === 'console'
              ? undefined
              : () => {
                  void fill(format);
                }
          }
        />
      )}

      {sample === undefined ? null : 'problem' in sample ? (
        <Notice tone="failed" role="alert">
          {t('formEditor.sampleProblem', { file: sample.file, problem: sample.problem })}
        </Notice>
      ) : (
        <Notice tone="done" role="status">
          {`${t('formEditor.filled', { file: sample.file, count: sampleCount(sample.items) })}${
            sample.skipped.length === 0
              ? ''
              : ` ${t('formEditor.sampleSkipped', { names: sample.skipped.join(', ') })}`
          }`}
        </Notice>
      )}
    </div>
  );
}

interface ItemTableProps {
  readonly output: ToolOutput;
  readonly format: DataFormat;
  /** The problems of this result; the table shows those of its values. */
  readonly problems: readonly FormProblem[];
  readonly onChange: (output: ToolOutput) => void;
  /** Reads a sample file, for the formats that have one. */
  readonly onFill: (() => void) | undefined;
}

/** The values a Data result reads, one row each, with the column its format needs. */
function ItemTable({ output, format, problems, onChange, onFill }: ItemTableProps) {
  const id = useId();
  const items = resultItems(output);
  const words = FORMAT_WORDS[format];
  const types = format === 'json' ? OUTPUT_FIELD_TYPES : OUTPUT_VALUE_TYPES;
  const header = 'csv' in output && output.header;
  // The column that tells this format's values apart: where each is found, or none for JSON.
  const third: { key: 'heading' | 'key' | 'after'; label: MessageKey } | undefined =
    format === 'csv'
      ? header
        ? { key: 'heading', label: 'formEditor.headingInFile' }
        : undefined
      : format === 'keyValue'
        ? { key: 'key', label: 'formEditor.keyInFile' }
        : format === 'console'
          ? { key: 'after', label: 'formEditor.comesAfter' }
          : undefined;

  function edit(index: number, key: keyof ResultItem, value: string | boolean | undefined) {
    const item = items[index];
    if (item === undefined) return;
    onChange(withItems(output, replaced(items, index, withItemField(item, key, value))));
  }

  const messages = fieldMessages(problems, 'values');
  const problemId = `${id}-problem`;

  /** Marks a cell its value's problems are about. */
  function cell(index: number, key: string) {
    const wrong = problems.some(
      (problem) => problem.field === 'values' && problem.item === index && problem.cell === key,
    );
    return wrong ? { 'aria-invalid': true as const, 'aria-describedby': problemId } : {};
  }

  function cellLabel(item: ResultItem, index: number, column: MessageKey): string {
    return `${item.name || String(index + 1)} · ${t(column)}`;
  }

  return (
    <div className="field" data-field="values">
      <span className="field-label" id={`${id}-title`}>
        {t(words.read)}
      </span>
      <table className="result-items" aria-labelledby={`${id}-title`}>
        <thead>
          <tr>
            <th scope="col">{t('formEditor.name')}</th>
            <th scope="col">{t('formEditor.type')}</th>
            {third === undefined ? null : <th scope="col">{t(third.label)}</th>}
            <th scope="col">{t('formEditor.description')}</th>
            {format === 'json' ? <th scope="col">{t('formEditor.secret')}</th> : null}
            <th scope="col">
              <span className="visually-hidden">{t('formEditor.delete')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((item, index) => (
            // Keyed by place: the name, the only thing that tells values apart, is edited here.
            <tr key={index} data-field={`values.${String(index)}`}>
              <td>
                <input
                  className="mono"
                  spellCheck={false}
                  {...cell(index, 'name')}
                  aria-label={cellLabel(item, index, 'formEditor.name')}
                  value={item.name}
                  onChange={(event) => {
                    edit(index, 'name', event.target.value);
                  }}
                />
              </td>
              <td>
                <select
                  {...cell(index, 'type')}
                  aria-label={cellLabel(item, index, 'formEditor.type')}
                  value={item.type}
                  onChange={(event) => {
                    edit(index, 'type', event.target.value);
                  }}
                >
                  {types.map((type) => (
                    <option key={type} value={type}>
                      {t(ITEM_TYPE_TEXT[type])}
                    </option>
                  ))}
                </select>
              </td>
              {third === undefined ? null : (
                <td>
                  <input
                    className="mono"
                    spellCheck={false}
                    {...cell(index, third.key)}
                    aria-label={cellLabel(item, index, third.label)}
                    placeholder={third.key === 'after' ? 'Resized:' : item.name}
                    value={item[third.key] ?? ''}
                    onChange={(event) => {
                      edit(index, third.key, event.target.value);
                    }}
                  />
                </td>
              )}
              <td>
                <input
                  aria-label={cellLabel(item, index, 'formEditor.description')}
                  value={item.description ?? ''}
                  onChange={(event) => {
                    edit(index, 'description', event.target.value);
                  }}
                />
              </td>
              {format === 'json' ? (
                <td className="result-items-check">
                  <input
                    type="checkbox"
                    {...cell(index, 'secret')}
                    aria-label={cellLabel(item, index, 'formEditor.secret')}
                    checked={item.secret === true}
                    disabled={item.type !== 'string'}
                    onChange={(event) => {
                      edit(index, 'secret', event.target.checked);
                    }}
                  />
                </td>
              ) : null}
              <td className="result-items-actions">
                <button
                  type="button"
                  className="icon-button"
                  aria-label={t('formEditor.deleteItem', { name: item.name || String(index + 1) })}
                  title={t('formEditor.deleteItem', { name: item.name || String(index + 1) })}
                  disabled={items.length === 1}
                  onClick={() => {
                    onChange(withItems(output, removed(items, index)));
                  }}
                >
                  <Trash2 className="icon" aria-hidden="true" />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <FieldProblems id={problemId} messages={messages} />
      <div className="field-row result-items-add">
        <button
          type="button"
          onClick={() => {
            onChange(withItems(output, [...items, newItem(output)]));
          }}
        >
          {t(words.add)}
        </button>
        {onFill === undefined ? null : (
          <button type="button" onClick={onFill}>
            {t('formEditor.fillFromSample')}
          </button>
        )}
      </div>
      <span className="field-hint">{t(words.gets)}</span>
    </div>
  );
}
