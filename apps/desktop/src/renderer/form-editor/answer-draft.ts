import type { ToolScriptEntry } from '@bildora/protocol';
import type { FormDraft } from './form-draft.js';

/** Sets the console answers, leaving the key out when there are none, as the file must. */
export function withAnswers(draft: FormDraft, answers: readonly ToolScriptEntry[]): FormDraft {
  if (answers.length > 0) return { ...draft, stdin: [...answers] };
  return Object.fromEntries(Object.entries(draft).filter(([key]) => key !== 'stdin')) as FormDraft;
}

function without(answer: ToolScriptEntry, key: 'expect' | 'timeout'): ToolScriptEntry {
  return Object.fromEntries(
    Object.entries(answer).filter(([name]) => name !== key),
  ) as unknown as ToolScriptEntry;
}

/** The text to wait for. Empty means the answer follows the one before at once. */
export function withExpect(answer: ToolScriptEntry, text: string): ToolScriptEntry {
  return text === '' ? without(answer, 'expect') : { ...answer, expect: text };
}

/** Seconds to wait for the text, or the default wait when left out. */
export function withTimeout(answer: ToolScriptEntry, seconds: number | undefined): ToolScriptEntry {
  return seconds === undefined ? without(answer, 'timeout') : { ...answer, timeout: seconds };
}

/** Reads the seconds field: empty is no limit of its own, anything else is kept to be checked. */
export function secondsFromText(text: string): number | undefined {
  return text.trim() === '' ? undefined : Number(text);
}

export function newAnswer(): ToolScriptEntry {
  return { send: '' };
}

/** A copy of an answer, right after it. */
export function duplicatedAnswer(
  answers: readonly ToolScriptEntry[],
  index: number,
): ToolScriptEntry[] {
  const answer = answers[index];
  return answer === undefined
    ? [...answers]
    : [...answers.slice(0, index + 1), { ...answer }, ...answers.slice(index + 1)];
}
