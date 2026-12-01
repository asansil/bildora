import { useEffect, useId } from 'react';
import type { ToolOutput, ToolParameter } from '@bildora/protocol';
import { t } from '../../shared/i18n/translate.js';
import { ResultDetails } from './ResultDetails.js';
import { useEditableRows } from './editable-rows.js';
import { RowProblemMark } from './field-problems.js';
import { problemsIn } from './form-problems.js';
import type { FormProblem, Reveal } from './form-problems.js';
import { offeredText, resultKindText, resultWhereText, typeText } from './form-text.js';
import { moved, removed, replaced } from './parameter-draft.js';
import { RESULT_KINDS, duplicatedResult, newResult } from './result-draft.js';
import type { ReferenceChoice } from './value-references.js';

interface ResultsSectionProps {
  readonly parameters: readonly ToolParameter[];
  readonly outputs: readonly ToolOutput[];
  /** What `{` offers in result paths. */
  readonly pathChoices: readonly ReferenceChoice[];
  /** The draft's problems; each row shows its own. */
  readonly problems: readonly FormProblem[];
  readonly reveal: Reveal | undefined;
  readonly onChange: (outputs: ToolOutput[]) => void;
}

const ADD_TEXT = {
  file: 'formEditor.addFile',
  folder: 'formEditor.addFolder',
  data: 'formEditor.addData',
} as const;

/**
 * Everything later blocks can use, in the order of the pick-whip menu. What the program creates
 * are rows that open one at a time, like parameters, with the same right-click menu.
 */
export function ResultsSection({
  parameters,
  outputs,
  pathChoices,
  problems,
  reveal,
  onChange,
}: ResultsSectionProps) {
  const id = useId();
  const { open, opened, show, rowProps, rowMenu, moreButton } = useEditableRows(outputs.length, {
    duplicate: (index) => {
      onChange(duplicatedResult(outputs, index));
    },
    move: (index, step) => {
      onChange(moved(outputs, index, step));
    },
    remove: (index) => {
      onChange(removed(outputs, index));
    },
  });

  useEffect(() => {
    if (reveal?.problem.row !== undefined) show(reveal.problem.row);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- each request opens its row once
  }, [reveal]);

  function add(kind: (typeof RESULT_KINDS)[number]): void {
    onChange([...outputs, newResult(outputs, kind)]);
    opened(outputs.length);
  }

  return (
    <section className="form-editor-section" aria-labelledby={`${id}-heading`} data-scope="results">
      <h2 id={`${id}-heading`}>{t('formEditor.results')}</h2>
      <p className="field-hint">{t('formEditor.resultsHint')}</p>

      <div className="result-group">
        <h3>
          {t('formEditor.always')} <span className="field-hint">{t('formEditor.alwaysHint')}</span>
        </h3>
        <ul className="result-list">
          <li>
            <span>{t('formEditor.result')}</span>
            <span className="field-hint">{t('formEditor.resultValues')}</span>
          </li>
          <li>
            <span>{t('formEditor.exitCode')}</span>
            <span className="field-hint">{t('formEditor.typeInteger')}</span>
          </li>
        </ul>
      </div>

      <div className="result-group">
        <h3>
          {t('formEditor.fromForm')}{' '}
          <span className="field-hint">{t('formEditor.fromFormHint')}</span>
        </h3>
        {parameters.length === 0 ? (
          <p className="empty">{t('formEditor.noParameters')}</p>
        ) : (
          <ul className="result-list">
            {parameters.map((parameter, index) => {
              const kept = offeredText(parameter);
              return (
                // Keyed by place: names can repeat while the person types one.
                <li key={index} className={kept === undefined ? undefined : 'is-kept'}>
                  <span className="truncate">{parameter.label}</span>
                  <span className="field-hint">{kept ?? typeText(parameter)}</span>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="result-group">
        <h3 id={`${id}-creates`}>
          {t('formEditor.creates')}{' '}
          <span className="field-hint">{t('formEditor.createsHint')}</span>
        </h3>
        {outputs.length === 0 ? (
          <p className="empty">{t('formEditor.noResults')}</p>
        ) : (
          <div className="parameter-list">
            <ul aria-labelledby={`${id}-creates`}>
              {outputs.map((output, index) => {
                const isOpen = open === index;
                const where = resultWhereText(output);
                const rowProblems = problemsIn(problems, 'results', index);
                return (
                  // Keyed by place: the name, the only thing that tells rows apart, is edited here.
                  <li
                    key={index}
                    className={isOpen ? 'parameter-item is-open' : 'parameter-item'}
                    data-scope={`results.${String(index)}`}
                  >
                    <div className="parameter-head">
                      <button
                        {...rowProps(index, `${id}-details-${String(index)}`)}
                        className="parameter-row result-row"
                      >
                        <span>
                          <span className="result-kind">{resultKindText(output)}</span>
                        </span>
                        <code className="truncate">{output.name}</code>
                        <code className="truncate" title={where}>
                          {where}
                        </code>
                        <RowProblemMark shown={rowProblems.length > 0} />
                      </button>
                      {moreButton(index, t('formEditor.resultMenu', { name: output.name }))}
                    </div>
                    {isOpen ? (
                      <div
                        id={`${id}-details-${String(index)}`}
                        role="group"
                        aria-label={output.name}
                        className="parameter-details-box"
                      >
                        <ResultDetails
                          output={output}
                          problems={rowProblems}
                          choices={pathChoices}
                          onChange={(next) => {
                            onChange(replaced(outputs, index, next));
                          }}
                        />
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        <div className="field-row parameter-add" role="group" aria-labelledby={`${id}-add`}>
          <span className="field-hint" id={`${id}-add`}>
            {t('formEditor.addResult')}
          </span>
          {RESULT_KINDS.map((kind) => (
            <button
              key={kind}
              type="button"
              onClick={() => {
                add(kind);
              }}
            >
              {t(ADD_TEXT[kind])}
            </button>
          ))}
          {outputs.length === 0 ? null : (
            <span className="field-hint">{t('formEditor.resultsRowsHint')}</span>
          )}
        </div>
      </div>

      {rowMenu((index) => t('formEditor.resultMenu', { name: outputs[index]?.name ?? '' }))}
    </section>
  );
}
