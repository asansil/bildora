import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import { t } from '../../shared/i18n/translate.js';
import type {
  FormProblemView,
  OpenedFormView,
  PathVariableView,
  ToolView,
} from '../../shared/ipc-contract.js';
import { Dialog } from '../shell/Dialog.js';
import { ProgramIcon } from '../shell/ProgramIcon.js';
import { ConsoleAnswersSection } from './ConsoleAnswersSection.js';
import { FormPreview } from './FormPreview.js';
import { IdentitySection } from './IdentitySection.js';
import { ParametersSection } from './ParametersSection.js';
import { PermissionsSection } from './PermissionsSection.js';
import { ResultsSection } from './ResultsSection.js';
import {
  draftDiffers,
  draftFromManifest,
  manifestPath,
  withParameterRenamed,
} from './form-draft.js';
import type { FormDraft } from './form-draft.js';
import { withAnswers } from './answer-draft.js';
import { formProblems, problemsIn } from './form-problems.js';
import type { FormProblem, FormSection, Reveal } from './form-problems.js';
import type { ReferenceChoice } from './value-references.js';

const api = window.bildora;

/** How long the editor waits after a change before it checks the draft, so typing stays smooth. */
const CHECK_DELAY_MS = 150;
/** Frames the editor waits for a row to open before it gives up focusing the problem's field. */
const REVEAL_FRAMES = 10;
const FOCUSABLE =
  'input:not([disabled]), select:not([disabled]), textarea, [contenteditable="true"], button:not([disabled])';

/** Focuses the field a problem marks once its row is open, or the row itself. */
function focusProblem(root: HTMLElement, problem: FormProblem, frames = REVEAL_FRAMES): void {
  const scope = root.querySelector<HTMLElement>(
    `[data-scope="${problem.row === undefined ? problem.section : `${problem.section}.${String(problem.row)}`}"]`,
  );
  const field =
    problem.item === undefined ? problem.field : `${problem.field ?? ''}.${String(problem.item)}`;
  const marked =
    field === undefined
      ? null
      : (scope?.querySelector<HTMLElement>(`[data-field="${field}"]`) ?? null);
  const target = marked?.matches(FOCUSABLE)
    ? marked
    : marked?.querySelector<HTMLElement>(FOCUSABLE);
  if (target !== null && target !== undefined) {
    target.scrollIntoView({ block: 'center' });
    target.focus();
    return;
  }
  if (frames > 0) {
    requestAnimationFrame(() => {
      focusProblem(root, problem, frames - 1);
    });
    return;
  }
  scope?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
}

/** Why the last Save or Open that file did not go through, shown until the form changes. */
type SaveNote =
  | { readonly kind: 'no-folder' }
  | {
      readonly kind: 'refused';
      readonly path: string;
      readonly refused: 'missing' | 'unreadable' | 'level-0' | 'other-tool' | 'other-program';
      readonly detail?: string;
    };

function noteText(note: SaveNote): string {
  if (note.kind === 'no-folder') return t('formEditor.saveNoFolder');
  const { path, detail = '' } = note;
  switch (note.refused) {
    case 'missing':
      return t('formEditor.openMissing', { path });
    case 'unreadable':
      return t('formEditor.openUnreadable', { path, detail });
    case 'level-0':
      return t('formEditor.openLevel0', { path });
    case 'other-tool':
      return t('formEditor.openOtherTool', { path, id: detail });
    case 'other-program':
      return t('formEditor.openOtherProgram', { path, program: detail });
  }
}

interface FormEditorProps {
  readonly tool: ToolView;
  /** Categories the installed tools use, offered in the Category field. */
  readonly categories: readonly string[];
  readonly onDirty: (dirty: boolean) => void;
  /** Told once the file is written and the tool registered from it, so the editor can close. */
  readonly onSaved: (path: string) => void;
  readonly onError: (error: unknown) => void;
}

/** Gives a tool a form, or changes the one it has: Bildora writes the `tool.yaml` from it. */
export function FormEditor({ tool, categories, onDirty, onSaved, onError }: FormEditorProps) {
  const [initial, setInitial] = useState<FormDraft>();
  const [draft, setDraft] = useState<FormDraft>();
  const [pathVariables, setPathVariables] = useState<readonly PathVariableView[]>([]);
  // What the schema found, with the draft it checked: the page shows problems of that draft.
  const [checked, setChecked] = useState<{
    readonly draft: FormDraft;
    readonly problems: readonly FormProblemView[];
  }>();
  const [reveal, setReveal] = useState<Reveal>();
  // The file beside the program as the editor read it; saving edits it keeping its comments.
  const [opened, setOpened] = useState<OpenedFormView>();
  const [saving, setSaving] = useState(false);
  const [saveNote, setSaveNote] = useState<SaveNote>();
  // A tool.yaml found beside the program that the editor did not open: asks before replacing it.
  const [replacing, setReplacing] = useState<string>();
  const page = useRef<HTMLDivElement>(null);
  const id = useId();

  // Read once: the tool's file can change on disk, but the editor keeps what it opened with.
  useEffect(() => {
    let current = true;
    api.formOpen(tool.id).then(
      ({ manifest, opened: file }) => {
        if (current) {
          const start = draftFromManifest(manifest);
          setInitial(start);
          setDraft(start);
          setOpened(file);
        }
      },
      (error: unknown) => {
        if (current) onError(error);
      },
    );
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the editor reads its tool once
  }, [tool.id]);

  // Offered in result paths as they are now; a variable added in Settings shows when the editor opens again.
  useEffect(() => {
    let current = true;
    api.listPathVariables().then(
      (variables) => {
        if (current) setPathVariables(variables);
      },
      (error: unknown) => {
        if (current) onError(error);
      },
    );
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read once, as the tool is
  }, []);

  useEffect(() => {
    if (draft === undefined) return undefined;
    let current = true;
    const timer = window.setTimeout(() => {
      api.formProblems(draft).then(
        (problems) => {
          if (current) setChecked({ draft, problems });
        },
        (error: unknown) => {
          if (current) onError(error);
        },
      );
    }, CHECK_DELAY_MS);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- errors go to the same place
  }, [draft]);

  const problems = useMemo(
    () => (checked === undefined ? [] : formProblems(checked.problems, checked.draft)),
    [checked],
  );
  // Save waits until the schema has checked what the page shows, and found nothing.
  const canSave =
    checked !== undefined && checked.draft === draft && problems.length === 0 && !saving;

  useEffect(() => {
    if (reveal !== undefined && page.current !== null) focusProblem(page.current, reveal.problem);
  }, [reveal]);

  function revealIn(section: FormSection): Reveal | undefined {
    return reveal?.problem.section === section ? reveal : undefined;
  }

  const parameters = draft?.parameters;
  const answerChoices = useMemo<ReferenceChoice[]>(
    () => (parameters ?? []).map(({ name, label }) => ({ kind: 'params' as const, name, label })),
    [parameters],
  );
  // A secret leaves no value in the run's record, so a path cannot be made from it.
  const pathChoices = useMemo<ReferenceChoice[]>(
    () => [
      ...(parameters ?? [])
        .filter((parameter) => !('secret' in parameter && parameter.secret))
        .map(({ name, label }) => ({ kind: 'params' as const, name, label })),
      ...pathVariables.map(({ name, value }) => ({ kind: 'paths' as const, name, label: value })),
    ],
    [parameters, pathVariables],
  );

  function change(next: FormDraft): void {
    setDraft(next);
    setSaveNote(undefined);
    if (initial !== undefined) onDirty(draftDiffers(next, initial));
  }

  function save(replace = false): void {
    if (draft === undefined || !canSave) return;
    setSaving(true);
    setReplacing(undefined);
    api
      .formSave({
        toolId: tool.id,
        manifest: draft,
        ...(opened === undefined ? {} : { opened }),
        ...(replace ? { replace } : {}),
      })
      .then(
        (result) => {
          if (result.status === 'saved') {
            onDirty(false);
            onSaved(result.path);
          } else if (result.status === 'exists') {
            setReplacing(result.path);
          } else {
            setSaveNote({ kind: 'no-folder' });
          }
        },
        (error: unknown) => {
          onError(error);
        },
      )
      .finally(() => {
        setSaving(false);
      });
  }

  /** Shows the file already beside the program in place of the draft, to change it keeping its comments. */
  function openThatFile(path: string): void {
    if (draft === undefined) return;
    setReplacing(undefined);
    api.formOpenFile({ toolId: tool.id, manifest: draft }).then(
      (result) => {
        if (result.status === 'refused') {
          const { refused, detail } = result;
          setSaveNote({
            kind: 'refused',
            path,
            refused,
            ...(detail === undefined ? {} : { detail }),
          });
          return;
        }
        const start = draftFromManifest(result.manifest);
        setInitial(start);
        setDraft(start);
        setOpened(result.opened);
        setSaveNote(undefined);
        onDirty(false);
      },
      (error: unknown) => {
        onError(error);
      },
    );
  }

  const name = draft?.name ?? tool.name;
  const program = draft?.run.program ?? tool.program;
  return (
    <article className="form-editor" data-testid="form-editor">
      <header className="form-editor-header">
        <ProgramIcon tool={tool} />
        <h1 title={name}>{t('formEditor.title', { name: name || tool.name })}</h1>
        <code className="path truncate" title={manifestPath(program)}>
          {manifestPath(program)}
        </code>
        <span className="form-editor-header-actions">
          <button
            type="button"
            className="primary"
            disabled={!canSave}
            aria-describedby={problems.length === 0 ? undefined : `${id}-problems`}
            onClick={() => {
              save();
            }}
          >
            {saving ? t('formEditor.saving') : t('formEditor.save')}
          </button>
        </span>
      </header>
      {saveNote === undefined ? null : (
        <div className="notice notice-warning" role="status" data-testid="form-save-note">
          <TriangleAlert className="icon" aria-hidden="true" />
          <span>{noteText(saveNote)}</span>
        </div>
      )}
      {replacing === undefined ? null : (
        <Dialog
          title={t('formEditor.replaceTitle')}
          onClose={() => {
            setReplacing(undefined);
          }}
        >
          <p>{t('formEditor.replaceBody', { path: replacing })}</p>
          <p className="muted">{t('formEditor.replaceHint')}</p>
          <div className="dialog-actions">
            <button
              type="button"
              autoFocus
              onClick={() => {
                setReplacing(undefined);
              }}
            >
              {t('form.cancel')}
            </button>
            <button
              type="button"
              onClick={() => {
                openThatFile(replacing);
              }}
            >
              {t('formEditor.openThatFile')}
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => {
                save(true);
              }}
            >
              {t('formEditor.replace')}
            </button>
          </div>
        </Dialog>
      )}
      {draft === undefined || initial === undefined ? null : (
        <div className="form-editor-body">
          <div className="form-editor-page" ref={page}>
            {problems.length === 0 ? null : (
              <div className="notice notice-failed form-problems" data-testid="form-problems">
                <TriangleAlert className="icon" aria-hidden="true" />
                <div>
                  <strong id={`${id}-problems`}>
                    {t('formEditor.problems', { count: problems.length })}
                  </strong>
                  <ul>
                    {problems.map((problem, index) => (
                      <li key={index}>
                        <button
                          type="button"
                          className="link-button"
                          onClick={() => {
                            setReveal({ problem, count: (reveal?.count ?? 0) + 1 });
                          }}
                        >
                          {problem.where}
                        </button>
                        : {problem.message}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
            <IdentitySection
              draft={draft}
              problems={problemsIn(problems, 'identity')}
              reveal={revealIn('identity')}
              // Only a tool without a form had its interpreter found when it was added.
              interpreterFound={tool.level === 0 && initial.interpreter !== undefined}
              categories={categories}
              onChange={change}
            />
            <ParametersSection
              parameters={draft.parameters}
              problems={problems}
              reveal={revealIn('parameters')}
              onChange={(parameters, rename) => {
                const next = { ...draft, parameters };
                change(rename ? withParameterRenamed(next, rename.from, rename.to) : next);
              }}
            />
            <ResultsSection
              parameters={draft.parameters}
              outputs={draft.outputs}
              pathChoices={pathChoices}
              problems={problems}
              reveal={revealIn('results')}
              onChange={(outputs) => {
                change({ ...draft, outputs });
              }}
            />
            <PermissionsSection
              permissions={draft.permissions}
              onChange={(permissions) => {
                change({ ...draft, permissions });
              }}
            />
            <ConsoleAnswersSection
              answers={draft.stdin ?? []}
              choices={answerChoices}
              problems={problems}
              onChange={(answers) => {
                change(withAnswers(draft, answers));
              }}
            />
          </div>
          <FormPreview draft={draft} onError={onError} />
        </div>
      )}
    </article>
  );
}
