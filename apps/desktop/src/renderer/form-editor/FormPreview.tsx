import { useEffect, useId, useMemo, useState } from 'react';
import { t } from '../../shared/i18n/translate.js';
import type { FormPreviewView, ParameterView } from '../../shared/ipc-contract.js';
import { viewOfParameter } from '../../shared/parameter-view.js';
import { ParameterForm } from '../tools/ParameterForm.js';
import { initialValues, shownParameters } from '../tools/parameter-form.js';
import type { FormValue } from '../tools/parameter-form.js';
import type { FormDraft } from './form-draft.js';

const api = window.bildora;

/** How long the preview waits after a change before it asks again, so typing stays smooth. */
const PREVIEW_DELAY_MS = 150;
/** What the preview sends for a secret typed in it: the value itself never leaves the page. */
const SECRET_STAND_IN = '••••••';

type View = 'form' | 'file';

/** The parameters a form can show while names are still being typed: one field per name. */
function formParameters(draft: FormDraft): ParameterView[] {
  const seen = new Set<string>();
  return draft.parameters.flatMap((parameter) => {
    if (parameter.name === '' || seen.has(parameter.name)) return [];
    seen.add(parameter.name);
    return [viewOfParameter(parameter)];
  });
}

/** A value the person typed, while it still fits the field it was typed in. */
function fits(parameter: ParameterView, value: FormValue | undefined): value is FormValue {
  return value !== undefined && (typeof value === 'boolean') === (parameter.type === 'boolean');
}

interface FormPreviewProps {
  readonly draft: FormDraft;
  readonly onError: (error: unknown) => void;
}

/**
 * The form the tool gets once saved, built by the same component, with the command line it would
 * start; or the `tool.yaml` the editor writes. Values typed here only try the form out.
 */
export function FormPreview({ draft, onError }: FormPreviewProps) {
  const id = useId();
  const [view, setView] = useState<View>('form');
  const [typed, setTyped] = useState<Readonly<Record<string, FormValue>>>({});
  const [scripted, setScripted] = useState(true);
  const [preview, setPreview] = useState<FormPreviewView>();

  const parameters = useMemo(() => formParameters(draft), [draft]);
  const hasScript = draft.stdin !== undefined && parameters.some((p) => p.delivery === 'script');
  const shown = shownParameters(parameters, !hasScript || scripted);
  // Fields follow the defaults the editor sets until the person types in them.
  const values = useMemo(() => {
    const defaults = initialValues(parameters);
    return Object.fromEntries(
      parameters.map((parameter) => {
        const value = typed[parameter.name];
        return [parameter.name, fits(parameter, value) ? value : defaults[parameter.name]];
      }),
    ) as Record<string, FormValue>;
  }, [parameters, typed]);

  useEffect(() => {
    let current = true;
    const form = Object.fromEntries(
      parameters.flatMap((parameter) => {
        const value = values[parameter.name];
        if (value === undefined) return [];
        const hidden = parameter.secret === true && value !== '';
        return [[parameter.name, hidden ? SECRET_STAND_IN : value]];
      }),
    );
    const timer = window.setTimeout(() => {
      api.formPreview(draft, form).then(
        (next) => {
          if (current) setPreview(next);
        },
        (error: unknown) => {
          if (current) onError(error);
        },
      );
    }, PREVIEW_DELAY_MS);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- errors go to the same place
  }, [draft, parameters, values]);

  function change(name: string, value: FormValue): void {
    setTyped((before) => ({ ...before, [name]: value }));
  }

  const command = preview?.command;
  return (
    <aside className="form-preview" aria-labelledby={`${id}-heading`} data-testid="form-preview">
      <header className="form-preview-header">
        <h2 id={`${id}-heading`}>{t('formEditor.preview')}</h2>
        <div className="segmented" role="group" aria-label={t('formEditor.previewShows')}>
          <button
            type="button"
            aria-pressed={view === 'form'}
            onClick={() => {
              setView('form');
            }}
          >
            {t('formEditor.previewForm')}
          </button>
          <button
            type="button"
            aria-pressed={view === 'file'}
            onClick={() => {
              setView('file');
            }}
          >
            tool.yaml
          </button>
        </div>
      </header>

      {view === 'file' ? (
        <pre className="form-preview-file" data-testid="preview-file" tabIndex={0}>
          {preview?.text ?? ''}
        </pre>
      ) : (
        <div className="form-preview-body">
          {hasScript ? (
            <div className="field script-choice">
              <label className="field-check">
                <input
                  type="checkbox"
                  checked={scripted}
                  aria-describedby={`${id}-script-hint`}
                  onChange={(event) => {
                    setScripted(event.target.checked);
                  }}
                />
                {t('runner.answerWithScript')}
              </label>
              <span className="field-hint" id={`${id}-script-hint`}>
                {t(scripted ? 'runner.answerWithScriptHint' : 'runner.answerInConsole')}
              </span>
            </div>
          ) : null}
          <ParameterForm
            parameters={shown}
            values={values}
            problems={{}}
            savedSecrets={[]}
            disabled={false}
            onChange={change}
            onBrowse={(name, request) => {
              void api.pickPath(request).then((path) => {
                if (path !== undefined) change(name, path);
              }, onError);
            }}
            onForget={() => undefined}
          />
          <div className="field">
            <span className="field-label" id={`${id}-command`}>
              {t('formEditor.commandLine')}
            </span>
            {command === undefined ? (
              <span className="field-hint">{t('formEditor.commandLineLater')}</span>
            ) : (
              <>
                <code
                  className="form-preview-command"
                  aria-labelledby={`${id}-command`}
                  data-testid="preview-command"
                >
                  {command.commandLine}
                </code>
                {command.environment.length === 0 ? null : (
                  <span className="field-hint" data-testid="preview-environment">
                    {t('formEditor.environment', {
                      variables: command.environment
                        .map(([name, value]) => `${name}=${value}`)
                        .join(', '),
                    })}
                  </span>
                )}
              </>
            )}
          </div>
          <p className="field-hint form-preview-note">{t('formEditor.previewNote')}</p>
        </div>
      )}
    </aside>
  );
}
