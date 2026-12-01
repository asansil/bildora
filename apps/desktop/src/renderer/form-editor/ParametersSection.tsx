import { useEffect, useId, useRef } from 'react';
import { NAME_PATTERN } from '@bildora/protocol';
import type { ToolParameter } from '@bildora/protocol';
import { t } from '../../shared/i18n/translate.js';
import { ParameterDetails } from './ParameterDetails.js';
import { useEditableRows } from './editable-rows.js';
import { RowProblemMark } from './field-problems.js';
import { problemsIn } from './form-problems.js';
import type { FormProblem, Reveal } from './form-problems.js';
import { reachesText, typeText } from './form-text.js';
import { duplicated, moved, newParameter, removed, replaced } from './parameter-draft.js';

export interface Rename {
  readonly from: string;
  readonly to: string;
}

/** Whether references can name `name` without meaning another parameter of the list. */
function ownName(name: string, parameters: readonly ToolParameter[], index: number): boolean {
  return (
    NAME_PATTERN.test(name) &&
    parameters.every((parameter, at) => at === index || parameter.name !== name)
  );
}

interface ParametersSectionProps {
  readonly parameters: readonly ToolParameter[];
  /** The draft's problems; each row shows its own. */
  readonly problems: readonly FormProblem[];
  readonly reveal: Reveal | undefined;
  /** `rename` says which name the draft's references should now follow, when one changed. */
  readonly onChange: (parameters: ToolParameter[], rename?: Rename) => void;
}

/**
 * The form's fields, one row each, in the order the form shows them. One row is open at a time;
 * its right-click menu, or the same keys on the row, duplicate, move and delete it.
 */
export function ParametersSection({
  parameters,
  problems,
  reveal,
  onChange,
}: ParametersSectionProps) {
  const id = useId();
  // The name references still use while the row's name is empty or taken, so they follow it once
  // it is a name of its own again.
  const referencedName = useRef<{ index: number; name: string }>(undefined);
  const { open, opened, show, rowProps, rowMenu, moreButton } = useEditableRows(parameters.length, {
    duplicate: (index) => {
      referencedName.current = undefined;
      onChange(duplicated(parameters, index, (label) => t('formEditor.copyLabel', { label })));
    },
    move: (index, step) => {
      referencedName.current = undefined;
      onChange(moved(parameters, index, step));
    },
    remove: (index) => {
      referencedName.current = undefined;
      onChange(removed(parameters, index));
    },
  });

  useEffect(() => {
    if (reveal?.problem.row !== undefined) show(reveal.problem.row);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- each request opens its row once
  }, [reveal]);

  function edit(index: number, next: ToolParameter): void {
    const list = replaced(parameters, index, next);
    const before = parameters[index];
    if (before === undefined || before.name === next.name) {
      onChange(list);
      return;
    }
    const from =
      referencedName.current?.index === index ? referencedName.current.name : before.name;
    if (ownName(from, parameters, index) && ownName(next.name, list, index)) {
      referencedName.current = undefined;
      onChange(list, { from, to: next.name });
    } else {
      referencedName.current = { index, name: from };
      onChange(list);
    }
  }

  function add(): void {
    const parameter = newParameter(parameters, (number) =>
      t('formEditor.newParameter', { number }),
    );
    onChange([...parameters, parameter]);
    opened(parameters.length);
  }

  return (
    <section
      className="form-editor-section"
      aria-labelledby={`${id}-heading`}
      data-scope="parameters"
    >
      <h2 id={`${id}-heading`}>{t('formEditor.parameters')}</h2>
      <p className="field-hint">{t('formEditor.parametersHint')}</p>
      {parameters.length === 0 ? (
        <p className="empty">{t('formEditor.noParameters')}</p>
      ) : (
        <div className="parameter-list">
          <div className="parameter-row is-heading" aria-hidden="true">
            <span>{t('formEditor.label')}</span>
            <span>{t('formEditor.name')}</span>
            <span>{t('formEditor.type')}</span>
            <span>{t('formEditor.reaches')}</span>
          </div>
          <ul aria-labelledby={`${id}-heading`}>
            {parameters.map((parameter, index) => {
              const isOpen = open === index;
              const rowProblems = problemsIn(problems, 'parameters', index);
              return (
                // Keyed by place: the name, the only thing that tells rows apart, is edited here.
                <li
                  key={index}
                  className={isOpen ? 'parameter-item is-open' : 'parameter-item'}
                  data-scope={`parameters.${String(index)}`}
                >
                  <div className="parameter-head">
                    <button
                      {...rowProps(index, `${id}-details-${String(index)}`)}
                      className="parameter-row"
                    >
                      <span className="truncate">{parameter.label}</span>
                      <code className="truncate">{parameter.name}</code>
                      <span className="truncate">
                        {typeText(parameter)}
                        {parameter.required ? (
                          <span className="field-required"> · {t('formEditor.required')}</span>
                        ) : null}
                      </span>
                      <code className="truncate">{reachesText(parameter)}</code>
                      <RowProblemMark shown={rowProblems.length > 0} />
                    </button>
                    {moreButton(index, t('formEditor.parameterMenu', { name: parameter.label }))}
                  </div>
                  {isOpen ? (
                    <div
                      id={`${id}-details-${String(index)}`}
                      role="group"
                      aria-label={parameter.label}
                      className="parameter-details-box"
                    >
                      <ParameterDetails
                        parameter={parameter}
                        problems={rowProblems}
                        onChange={(next) => {
                          edit(index, next);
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
      <div className="field-row parameter-add">
        <button type="button" onClick={add}>
          {t('formEditor.addParameter')}
        </button>
        {parameters.length === 0 ? null : (
          <span className="field-hint">{t('formEditor.rowsHint')}</span>
        )}
      </div>

      {rowMenu((index) => t('formEditor.parameterMenu', { name: parameters[index]?.label ?? '' }))}
    </section>
  );
}
