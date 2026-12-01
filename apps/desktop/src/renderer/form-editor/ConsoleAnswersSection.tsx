import { useId } from 'react';
import { Trash2 } from 'lucide-react';
import { STDIN_TIMEOUT_DEFAULT_SECONDS } from '@bildora/protocol';
import type { ToolScriptEntry } from '@bildora/protocol';
import { t } from '../../shared/i18n/translate.js';
import { ParsedInput } from './ParsedInput.js';
import { ReferenceField } from './ReferenceField.js';
import {
  duplicatedAnswer,
  newAnswer,
  secondsFromText,
  withExpect,
  withTimeout,
} from './answer-draft.js';
import { useEditableRows } from './editable-rows.js';
import { FieldProblems, invalidProps } from './field-problems.js';
import { fieldMessages, problemsIn } from './form-problems.js';
import type { FormProblem } from './form-problems.js';
import { moved, removed, replaced } from './parameter-draft.js';
import type { ReferenceChoice } from './value-references.js';

interface ConsoleAnswersSectionProps {
  readonly answers: readonly ToolScriptEntry[];
  /** What `{` offers in Then type: the form's parameters, secrets included. */
  readonly choices: readonly ReferenceChoice[];
  /** The draft's problems; each answer shows its own. */
  readonly problems: readonly FormProblem[];
  readonly onChange: (answers: ToolScriptEntry[]) => void;
}

/**
 * What Bildora types when the program stops to ask something in its console, in the order the
 * program asks. Each answer's number opens its menu, to duplicate, move or delete it.
 */
export function ConsoleAnswersSection({
  answers,
  choices,
  problems,
  onChange,
}: ConsoleAnswersSectionProps) {
  const id = useId();
  const { opened, rowProps, rowMenu } = useEditableRows(
    answers.length,
    {
      duplicate: (index) => {
        onChange(duplicatedAnswer(answers, index));
      },
      move: (index, step) => {
        onChange(moved(answers, index, step));
      },
      remove: (index) => {
        onChange(removed(answers, index));
      },
    },
    { opens: false },
  );

  function edit(index: number, answer: ToolScriptEntry): void {
    onChange(replaced(answers, index, answer));
  }

  function add(): void {
    onChange([...answers, newAnswer()]);
    opened(answers.length);
  }

  return (
    <section className="form-editor-section" aria-labelledby={`${id}-heading`} data-scope="answers">
      <h2 id={`${id}-heading`}>{t('formEditor.answers')}</h2>
      <p className="field-hint">{t('formEditor.answersHint')}</p>
      <FieldProblems
        id={`${id}-problem`}
        messages={problemsIn(problems, 'answers').map(({ message }) => message)}
      />
      {answers.length === 0 ? (
        <p className="form-editor-empty">{t('formEditor.noAnswers')}</p>
      ) : (
        <ol className="answer-list" aria-labelledby={`${id}-heading`}>
          {answers.map((answer, index) => {
            const key = `${id}-${String(index)}`;
            const number = String(index + 1);
            const answerProblems = problemsIn(problems, 'answers', index);
            const messages = (field: string) => fieldMessages(answerProblems, field);
            const problemId = `${key}-problem`;
            return (
              // Answers have no name of their own, and their order is what they mean.
              <li
                key={index}
                className={answerProblems.length === 0 ? 'answer-item' : 'answer-item has-problem'}
                data-scope={`answers.${String(index)}`}
              >
                <button
                  {...rowProps(index, key)}
                  className="answer-number"
                  aria-label={t('formEditor.answerMenu', { number })}
                >
                  {number}
                </button>
                <div className="field" data-field="expect">
                  <label className="field-label" htmlFor={`${key}-expect`}>
                    {t('formEditor.waitFor')}
                  </label>
                  <input
                    id={`${key}-expect`}
                    {...invalidProps(messages('expect'), problemId)}
                    className="mono"
                    spellCheck={false}
                    placeholder={t('formEditor.rightAfter')}
                    value={answer.expect ?? ''}
                    onChange={(event) => {
                      edit(index, withExpect(answer, event.target.value));
                    }}
                  />
                </div>
                <div className="field" data-field="send">
                  <span className="field-label" id={`${key}-send-label`}>
                    {t('formEditor.thenType')}
                  </span>
                  <ReferenceField
                    value={answer.send}
                    choices={choices}
                    labelledBy={`${key}-send-label`}
                    invalid={messages('send').length > 0}
                    describedBy={
                      invalidProps(messages('send'), problemId, `${id}-send-hint`)[
                        'aria-describedby'
                      ]
                    }
                    onChange={(send) => {
                      edit(index, { ...answer, send });
                    }}
                  />
                </div>
                <div className="field" data-field="timeout">
                  <label className="field-label" htmlFor={`${key}-timeout`}>
                    {t('formEditor.giveUpAfter')}
                  </label>
                  <ParsedInput
                    id={`${key}-timeout`}
                    {...invalidProps(messages('timeout'), problemId)}
                    type="number"
                    min={1}
                    step={1}
                    placeholder={t('formEditor.secondsShort', {
                      count: STDIN_TIMEOUT_DEFAULT_SECONDS,
                    })}
                    value={answer.timeout}
                    format={(seconds) => (seconds === undefined ? '' : String(seconds))}
                    parse={secondsFromText}
                    onChange={(seconds) => {
                      edit(index, withTimeout(answer, seconds));
                    }}
                  />
                </div>
                <button
                  type="button"
                  className="icon-button answer-delete"
                  aria-label={t('formEditor.deleteAnswer', { number })}
                  title={t('formEditor.deleteAnswer', { number })}
                  onClick={() => {
                    onChange(removed(answers, index));
                  }}
                >
                  <Trash2 size={16} aria-hidden="true" />
                </button>
                <FieldProblems
                  id={problemId}
                  messages={answerProblems.map(({ message }) => message)}
                />
              </li>
            );
          })}
        </ol>
      )}
      <div className="field-row parameter-add">
        <button type="button" onClick={add}>
          {t('formEditor.addAnswer')}
        </button>
        {answers.length === 0 ? null : (
          <span className="field-hint">
            <span id={`${id}-send-hint`}>
              {choices.length === 0
                ? t('formEditor.answersNoParameters')
                : t('formEditor.answersTypeHint', { brace: '{' })}
            </span>{' '}
            {t('formEditor.answersRowsHint')}
          </span>
        )}
      </div>

      {rowMenu((index) => t('formEditor.answerMenu', { number: String(index + 1) }))}
    </section>
  );
}
