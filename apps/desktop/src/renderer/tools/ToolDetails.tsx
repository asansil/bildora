import { Pencil, Play, RefreshCw, Square, Star } from 'lucide-react';
import { t } from '../../shared/i18n/translate.js';
import type { RunView, ToolRuntime, ToolView } from '../../shared/ipc-contract.js';
import { Notice } from '../shell/Notice.js';
import { ProgramIcon } from '../shell/ProgramIcon.js';
import { RunStateBadge } from '../shell/RunStateBadge.js';
import { ToolMoreButton } from './ToolMenu.js';
import { summarizeRuns } from './run-state.js';

export function failureText(run: RunView, tool: ToolView): string | undefined {
  const { failure, exitCode } = run;
  if (failure === undefined) {
    return undefined;
  }
  switch (failure.kind) {
    case 'exit-code':
      // The default policy on Windows refuses every script, and the console closes too fast to say.
      return t(
        /^(?:powershell|pwsh)$/i.test(tool.interpreter ?? '')
          ? 'failure.powershell'
          : 'failure.exitCode',
        {
          code: exitCode ?? 1,
        },
      );
    case 'program-not-found':
      return t('failure.programNotFound');
    case 'interpreter-not-found':
      return t('failure.interpreterNotFound');
    default:
      return t('failure.other', { message: failure.message });
  }
}

function resultText(run: RunView | undefined): string {
  if (run === undefined) {
    return t('tool.neverRun');
  }
  if (run.exitCode === undefined) {
    return t(`state.${run.status}`);
  }
  return t('tool.exitCode', { code: run.exitCode });
}

interface FavoriteButtonProps {
  readonly tool: ToolView;
  readonly favorite: boolean;
  readonly onToggle: () => void;
}

/** Marks a tool in this Workspace. Filled or hollow, so that it never relies on color. */
export function FavoriteButton({ tool, favorite, onToggle }: FavoriteButtonProps) {
  const label = t(favorite ? 'tool.unfavorite' : 'tool.favorite', { name: tool.name });
  return (
    <button
      type="button"
      className="icon-button favorite-button"
      aria-pressed={favorite}
      aria-label={label}
      title={label}
      onClick={onToggle}
    >
      <Star className="icon" aria-hidden="true" />
    </button>
  );
}

function runtimeText(runtime: Exclude<ToolRuntime, { status: 'ready' }>): {
  title: string;
  body: string;
} {
  switch (runtime.status) {
    case 'missing-variable':
      return {
        title: t('runtime.variableTitle', { variable: runtime.variable }),
        body: t('runtime.variableBody', { variable: runtime.variable }),
      };
    case 'missing-interpreter':
      return {
        title: t('runtime.interpreterTitle', { interpreter: runtime.interpreter }),
        body: t('runtime.interpreterBody', { interpreter: runtime.interpreter }),
      };
    case 'missing-program':
      return {
        title: t('runtime.programTitle'),
        body: t('runtime.programBody', { program: runtime.program }),
      };
  }
}

interface RuntimeWarningProps {
  readonly runtime: Exclude<ToolRuntime, { status: 'ready' }>;
  readonly onCheckAgain: () => void;
}

export function RuntimeWarning({ runtime, onCheckAgain }: RuntimeWarningProps) {
  const { title, body } = runtimeText(runtime);
  return (
    <Notice
      tone="warning"
      role="status"
      testId="runtime-warning"
      title={title}
      action={
        <button type="button" onClick={onCheckAgain}>
          <RefreshCw className="icon" aria-hidden="true" />
          {t('runtime.checkAgain')}
        </button>
      }
    >
      {body}
    </Notice>
  );
}

interface ToolDetailsProps {
  readonly tool: ToolView;
  readonly runs: readonly RunView[];
  readonly onLaunch: () => void;
  readonly onStop: (runId: string) => void;
  readonly onEdit: () => void;
  readonly onRemove: () => void;
  readonly onMove: () => void;
  readonly onCheckAgain: () => void;
  readonly onCreateForm: () => void;
  readonly favorite: boolean;
  readonly onToggleFavorite: () => void;
}

/** A tool in the work area. A level 0 program opens in its own window, so this shows its state. */
export function ToolDetails({
  tool,
  runs,
  onLaunch,
  onStop,
  onEdit,
  onRemove,
  onMove,
  onCheckAgain,
  onCreateForm,
  favorite,
  onToggleFavorite,
}: ToolDetailsProps) {
  const summary = summarizeRuns(runs, tool.key);
  const launchable = tool.level === 0 && tool.runtime.status === 'ready';
  const isRunning = summary.running.length > 0;
  const failure = summary.last === undefined ? undefined : failureText(summary.last, tool);

  return (
    <article className="tool" data-testid="tool-details">
      <header className="tool-header">
        <ProgramIcon tool={tool} />
        <h1 title={tool.name}>{tool.name}</h1>
        <FavoriteButton tool={tool} favorite={favorite} onToggle={onToggleFavorite} />
        <RunStateBadge
          state={summary.state}
          {...(summary.running.length > 1
            ? { label: t('tool.instances', { count: summary.running.length }) }
            : {})}
        />
        <ToolMoreButton
          tool={tool}
          running={isRunning}
          onEdit={onEdit}
          onMove={onMove}
          onRemove={onRemove}
        />
      </header>
      <code className="path" title={tool.program}>
        {tool.program}
      </code>
      {tool.description === undefined ? null : (
        <p className="tool-description">{tool.description}</p>
      )}

      <div className="actions">
        <button type="button" className="primary" disabled={!launchable} onClick={onLaunch}>
          <Play className="icon" aria-hidden="true" />
          {t('tool.launch')}
        </button>
        <button
          type="button"
          disabled={!isRunning}
          onClick={() => {
            for (const run of summary.running) {
              onStop(run.runId);
            }
          }}
        >
          <Square className="icon" aria-hidden="true" />
          {t('tool.stop')}
        </button>
      </div>

      {tool.level === 0 ? (
        <Notice
          role="status"
          testId="no-form"
          title={t('tool.noForm')}
          action={
            <button type="button" onClick={onCreateForm}>
              <Pencil className="icon" aria-hidden="true" />
              {t('tool.createForm')}
            </button>
          }
        >
          {t('tool.noFormBody')}
        </Notice>
      ) : null}
      {tool.runtime.status === 'ready' ? null : (
        <RuntimeWarning runtime={tool.runtime} onCheckAgain={onCheckAgain} />
      )}
      {tool.level === 0 ? null : <Notice role="status">{t('tool.laterVersion')}</Notice>}
      {failure === undefined ? null : (
        <Notice tone="failed" role="status" testId="run-failure">
          {failure}
        </Notice>
      )}

      <dl className="facts">
        <dt>{t('tool.scope')}</dt>
        <dd>{t(tool.scope === 'global' ? 'tool.scopeGlobal' : 'tool.scopeWorkspace')}</dd>
        <dt>{t('tool.category')}</dt>
        <dd>{tool.category ?? t('nav.uncategorized')}</dd>
        <dt>{t('tool.interpreter')}</dt>
        <dd>{tool.interpreter ?? t('tool.none')}</dd>
        <dt>{t('tool.lastResult')}</dt>
        <dd data-testid="last-result">{resultText(summary.last)}</dd>
      </dl>
    </article>
  );
}
