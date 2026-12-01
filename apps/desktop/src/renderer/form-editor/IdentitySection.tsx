import { useEffect, useId, useRef } from 'react';
import { TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { t } from '../../shared/i18n/translate.js';
import { FieldProblems, invalidProps } from './field-problems.js';
import { withText } from './form-draft.js';
import type { FormDraft } from './form-draft.js';
import { fieldMessages } from './form-problems.js';
import type { FormProblem, Reveal } from './form-problems.js';

/** The fields kept under More, which opens when one of them has a problem to show. */
const UNDER_MORE = new Set(['id', 'version', 'leftover']);

interface IdentitySectionProps {
  readonly draft: FormDraft;
  /** Set when the interpreter was found from the program when it was added. */
  readonly interpreterFound: boolean;
  /** Categories other tools use, offered as the person types. */
  readonly categories: readonly string[];
  /** The problems of this section's fields. */
  readonly problems: readonly FormProblem[];
  readonly reveal: Reveal | undefined;
  readonly onChange: (draft: FormDraft) => void;
}

/** What the tool is called, where it is grouped and what runs it, with the rarer details under More. */
export function IdentitySection({
  draft,
  interpreterFound,
  categories,
  problems,
  reveal,
  onChange,
}: IdentitySectionProps) {
  const id = useId();
  const more = useRef<HTMLDetailsElement>(null);

  // Opened before the editor focuses the field, which a closed More would hide.
  useEffect(() => {
    const field = reveal?.problem.field;
    if (field !== undefined && UNDER_MORE.has(field) && more.current !== null) {
      more.current.open = true;
    }
  }, [reveal]);

  /** A labelled field, with its problems and then its hint under it. */
  function field(key: string, label: string, control: ReactNode, hint: string) {
    return (
      <div className="field" data-field={key}>
        <label className="field-label" htmlFor={`${id}-${key}`}>
          {label}
        </label>
        {control}
        <FieldProblems id={`${id}-${key}-problem`} messages={fieldMessages(problems, key)} />
        <span className="field-hint" id={`${id}-${key}-hint`}>
          {hint}
        </span>
      </div>
    );
  }

  /** The control's id, its problems and the hint that describes it: every field here has one. */
  function described(key: string) {
    return {
      id: `${id}-${key}`,
      ...invalidProps(fieldMessages(problems, key), `${id}-${key}-problem`, `${id}-${key}-hint`),
    };
  }

  const hiddenProblems = problems.some(({ field }) => field !== undefined && UNDER_MORE.has(field));

  const interpreterHint = t(
    interpreterFound ? 'formEditor.interpreterFound' : 'form.interpreterHint',
  );
  return (
    <section
      className="form-editor-section"
      aria-labelledby={`${id}-identity`}
      data-scope="identity"
    >
      <h2 id={`${id}-identity`}>{t('formEditor.identity')}</h2>
      <div className="form-editor-pair">
        {field(
          'name',
          t('form.name'),
          <input
            {...described('name')}
            value={draft.name}
            maxLength={200}
            onChange={(event) => {
              onChange({ ...draft, name: event.target.value });
            }}
          />,
          t('formEditor.nameHint'),
        )}
        {field(
          'category',
          t('form.category'),
          <>
            <input
              {...described('category')}
              value={draft.category ?? ''}
              maxLength={200}
              list={`${id}-categories`}
              onChange={(event) => {
                onChange(withText(draft, 'category', event.target.value));
              }}
            />
            <datalist id={`${id}-categories`}>
              {categories.map((category) => (
                <option key={category} value={category} />
              ))}
            </datalist>
          </>,
          t('form.categoryHint'),
        )}
      </div>
      {field(
        'description',
        t('form.description'),
        <textarea
          {...described('description')}
          value={draft.description ?? ''}
          rows={2}
          maxLength={1000}
          onChange={(event) => {
            onChange(withText(draft, 'description', event.target.value));
          }}
        />,
        t('formEditor.descriptionHint'),
      )}
      <div className="form-editor-pair">
        <div className="field" data-field="program">
          <span className="field-label">{t('form.program')}</span>
          <code className="path" title={draft.run.program}>
            {draft.run.program}
          </code>
          <FieldProblems
            id={`${id}-program-problem`}
            messages={fieldMessages(problems, 'program')}
          />
        </div>
        {field(
          'interpreter',
          t('form.interpreter'),
          <input
            {...described('interpreter')}
            className="mono"
            value={draft.interpreter ?? ''}
            maxLength={200}
            spellCheck={false}
            onChange={(event) => {
              onChange(withText(draft, 'interpreter', event.target.value));
            }}
          />,
          interpreterHint,
        )}
      </div>

      <details className="form-editor-more" ref={more}>
        <summary>
          {t('formEditor.more')}
          {hiddenProblems ? (
            <TriangleAlert
              className="icon row-problem"
              role="img"
              aria-label={t('formEditor.rowHasProblems')}
            />
          ) : null}
        </summary>
        <div className="form-editor-pair">
          {field(
            'id',
            t('formEditor.id'),
            <input
              {...described('id')}
              className="mono"
              value={draft.id}
              maxLength={128}
              spellCheck={false}
              onChange={(event) => {
                onChange({ ...draft, id: event.target.value });
              }}
            />,
            t('formEditor.idHint'),
          )}
          {field(
            'version',
            t('formEditor.version'),
            <input
              {...described('version')}
              className="mono"
              value={draft.version}
              maxLength={64}
              spellCheck={false}
              onChange={(event) => {
                onChange({ ...draft, version: event.target.value });
              }}
            />,
            t('formEditor.versionHint'),
          )}
          {field(
            'leftover',
            t('formEditor.leftover'),
            <select
              {...described('leftover')}
              value={draft.leftoverProcesses}
              onChange={(event) => {
                onChange({
                  ...draft,
                  leftoverProcesses: event.target.value === 'keep' ? 'keep' : 'end',
                });
              }}
            >
              <option value="end">{t('formEditor.leftoverEnd')}</option>
              <option value="keep">{t('formEditor.leftoverKeep')}</option>
            </select>,
            t('formEditor.leftoverHint'),
          )}
        </div>
      </details>
    </section>
  );
}
