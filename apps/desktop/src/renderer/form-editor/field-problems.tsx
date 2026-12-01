import { TriangleAlert } from 'lucide-react';
import { t } from '../../shared/i18n/translate.js';

/** What a field's problems say, under it, read out with the control they describe. */
export function FieldProblems({ id, messages }: { id: string; messages: readonly string[] }) {
  if (messages.length === 0) return null;
  return (
    <span className="field-problem" id={id}>
      {messages.map((message, index) => (
        <span key={index}>{message}</span>
      ))}
    </span>
  );
}

/**
 * What a control needs to be read as wrong when it has problems: `aria-invalid`, and its problems
 * read before its hint.
 */
export function invalidProps(
  messages: readonly string[],
  problemId: string,
  hintId?: string,
): { 'aria-invalid'?: true; 'aria-describedby'?: string } {
  const described = [messages.length === 0 ? undefined : problemId, hintId]
    .filter((item) => item !== undefined)
    .join(' ');
  return {
    ...(messages.length === 0 ? {} : { 'aria-invalid': true as const }),
    ...(described === '' ? {} : { 'aria-describedby': described }),
  };
}

/** The mark a row shows while something in it has a problem. */
export function RowProblemMark({ shown }: { shown: boolean }) {
  return shown ? (
    <TriangleAlert
      className="icon row-problem"
      role="img"
      aria-label={t('formEditor.rowHasProblems')}
    />
  ) : (
    <span aria-hidden="true" />
  );
}
