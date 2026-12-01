import type { ReactNode } from 'react';
import { t } from '../../shared/i18n/translate.js';
import { Dialog } from './Dialog.js';

interface ConfirmDialogProps {
  readonly title: string;
  /** What happens if the person goes on, in a sentence or two. */
  readonly children: ReactNode;
  /** The label of the button that goes on, naming the action, such as "Delete". */
  readonly confirm: string;
  /**
   * `danger` for an action that loses something for good, drawn red; `default` otherwise. Every
   * question that deletes, discards or clears uses `danger`, so the risk looks the same everywhere.
   */
  readonly tone?: 'default' | 'danger';
  /** A third way out between Cancel and the action, such as "Keep running". */
  readonly other?: { readonly label: string; readonly onChoose: () => void };
  readonly onConfirm: () => void;
  readonly onClose: () => void;
}

/**
 * A question before an action: Cancel first and focused, so Enter never confirms by accident, then
 * any other way out, then the action itself.
 */
export function ConfirmDialog({
  title,
  children,
  confirm,
  tone = 'default',
  other,
  onConfirm,
  onClose,
}: ConfirmDialogProps) {
  return (
    <Dialog title={title} onClose={onClose}>
      {typeof children === 'string' ? <p>{children}</p> : children}
      <div className="dialog-actions">
        <button type="button" autoFocus onClick={onClose}>
          {t('form.cancel')}
        </button>
        {other === undefined ? null : (
          <button type="button" onClick={other.onChoose}>
            {other.label}
          </button>
        )}
        <button
          type="button"
          className={tone === 'danger' ? 'danger filled' : 'primary'}
          onClick={onConfirm}
        >
          {confirm}
        </button>
      </div>
    </Dialog>
  );
}
