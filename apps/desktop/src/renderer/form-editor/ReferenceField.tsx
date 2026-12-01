import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { t } from '../../shared/i18n/translate.js';
import { listKey, useActiveInView } from '../shell/list-navigation.js';
import {
  exactChoice,
  matchingChoices,
  referenceText,
  typedName,
  valueParts,
} from './value-references.js';
import type { ReferenceChoice } from './value-references.js';

interface ReferenceFieldProps {
  readonly id?: string;
  readonly value: string;
  /** What `{` offers. A reference to anything else shows as a chip marked unknown. */
  readonly choices: readonly ReferenceChoice[];
  /** The id of the text that names the field. */
  readonly labelledBy: string;
  readonly describedBy?: string | undefined;
  /** Marks the field as wrong while its value has a problem. */
  readonly invalid?: boolean;
  readonly placeholder?: string;
  readonly onChange: (value: string) => void;
}

/** Where the `{` being typed starts and the caret is, in the text node that holds both. */
interface Typed {
  readonly node: Text;
  readonly start: number;
  readonly end: number;
  readonly name: string;
}

const REFERENCE_ATTRIBUTE = 'data-reference';

/** The text the field's content stands for, chips written back as references. */
function serialize(node: Node): string {
  let text = '';
  node.childNodes.forEach((child) => {
    if (child instanceof Text) text += child.data;
    else if (child instanceof HTMLElement) {
      text += child.getAttribute(REFERENCE_ATTRIBUTE) ?? serialize(child);
    }
  });
  // One line: a program reads an answer up to Enter, and a path holds no line break.
  return text.replace(/[\r\n]/g, '');
}

function chipLabel(kind: ReferenceChoice['kind'], name: string, choice?: ReferenceChoice): string {
  if (kind === 'paths') return `paths.${name}`;
  return choice === undefined || choice.label === '' ? name : choice.label;
}

function chip(kind: ReferenceChoice['kind'], name: string, choices: readonly ReferenceChoice[]) {
  const choice = choices.find((item) => item.kind === kind && item.name === name);
  const element = document.createElement('span');
  const reference = referenceText(kind, name);
  element.className = choice === undefined ? 'reference-chip is-unknown' : 'reference-chip';
  element.contentEditable = 'false';
  element.setAttribute(REFERENCE_ATTRIBUTE, reference);
  element.title =
    choice === undefined
      ? t(kind === 'params' ? 'formEditor.chipNoParameter' : 'formEditor.chipNoPathVariable', {
          name,
        })
      : kind === 'paths'
        ? `${reference} · ${choice.label}`
        : reference;
  element.textContent = chipLabel(kind, name, choice);
  return element;
}

function render(field: HTMLElement, value: string, choices: readonly ReferenceChoice[]): void {
  field.replaceChildren(
    ...valueParts(value).map((part) =>
      'text' in part ? document.createTextNode(part.text) : chip(part.kind, part.name, choices),
    ),
  );
}

/** The `{` typed just before the caret, when the caret sits in plain text of this field. */
function typedAtCaret(field: HTMLElement): Typed | undefined {
  const selection = window.getSelection();
  const node = selection?.anchorNode;
  if (selection === null || !selection.isCollapsed || !(node instanceof Text)) return undefined;
  if (node.parentNode !== field) return undefined;
  const found = typedName(node.data.slice(0, selection.anchorOffset));
  return found === undefined
    ? undefined
    : { node, start: found.start, end: selection.anchorOffset, name: found.name };
}

/**
 * A one-line value that can hold parameters and path variables as chips. Typing `{` lists them,
 * filtered as one types; Enter or Tab inserts the chosen one, `}` after a whole name does the same,
 * and Esc keeps a plain `{`. The value holds them as the file does: `{{params.<name>}}`.
 */
export function ReferenceField({
  id,
  value,
  choices,
  labelledBy,
  describedBy,
  invalid = false,
  placeholder,
  onChange,
}: ReferenceFieldProps) {
  const listId = `${useId()}-choices`;
  const field = useRef<HTMLDivElement>(null);
  const [typed, setTyped] = useState<Typed>();
  const [active, setActive] = useState(0);
  // Esc closes the list until a new `{` is typed.
  const [closed, setClosed] = useState(true);
  const shownChoices = useRef('');

  const choicesKey = JSON.stringify(choices);
  useLayoutEffect(() => {
    const element = field.current;
    if (element === null) return;
    if (serialize(element) !== value || shownChoices.current !== choicesKey) {
      render(element, value, choices);
      shownChoices.current = choicesKey;
    }
  }, [value, choices, choicesKey]);

  // The `{` the list is open for, if it is.
  const openAt = closed ? undefined : typed;
  const listed = openAt === undefined ? [] : matchingChoices(openAt.name, choices);
  const open = openAt !== undefined;
  useActiveInView(field, open && listed.length > 0 ? `${listId}-${String(active)}` : undefined);

  function emit(): void {
    const element = field.current;
    if (element === null) return;
    // Deleting everything can leave a stray line break behind, which hides the placeholder.
    if (serialize(element) === '' && element.childNodes.length > 0) element.replaceChildren();
    onChange(serialize(element));
  }

  function follow(): void {
    const element = field.current;
    if (element === null) return;
    const next = typedAtCaret(element);
    setTyped(next);
    if (next === undefined) setClosed(true);
  }

  function insert(choice: ReferenceChoice, at: Typed): void {
    const range = document.createRange();
    range.setStart(at.node, at.start);
    range.setEnd(at.node, at.end);
    range.deleteContents();
    const element = chip(choice.kind, choice.name, choices);
    range.insertNode(element);
    range.setStartAfter(element);
    range.collapse(true);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    setTyped(undefined);
    setClosed(true);
    emit();
  }

  function keyDown(event: KeyboardEvent<HTMLDivElement>): void {
    const result =
      openAt === undefined
        ? undefined
        : listKey(event.key, active, listed.length, { tabAccepts: true });
    if (result?.kind === 'move') {
      event.preventDefault();
      setActive(result.index);
      return;
    }
    if (result?.kind === 'accept' && openAt !== undefined) {
      const chosen = listed[active];
      if (chosen !== undefined) {
        event.preventDefault();
        insert(chosen, openAt);
        return;
      }
    }
    if (open && result?.kind === 'close') {
      event.preventDefault();
      event.stopPropagation();
      setClosed(true);
      return;
    }
    if (event.key === '}' && typed !== undefined) {
      const chosen = exactChoice(typed.name, choices);
      if (chosen !== undefined) {
        event.preventDefault();
        insert(chosen, typed);
        return;
      }
    }
    // One line: Enter never breaks it.
    if (event.key === 'Enter') event.preventDefault();
  }

  return (
    <div className="reference-anchor">
      <div
        ref={field}
        id={id}
        className="reference-field mono"
        contentEditable
        suppressContentEditableWarning
        role="combobox"
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        {...(invalid ? { 'aria-invalid': true } : {})}
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        {...(open && listed.length > 0
          ? { 'aria-activedescendant': `${listId}-${String(active)}` }
          : {})}
        tabIndex={0}
        spellCheck={false}
        data-placeholder={placeholder}
        data-testid="reference-field"
        onInput={(event) => {
          emit();
          const data = event.nativeEvent.data;
          if (data?.includes('{') === true) {
            setClosed(false);
            setActive(0);
          }
          follow();
        }}
        onKeyDown={keyDown}
        onKeyUp={(event) => {
          if (event.key.startsWith('Arrow') || event.key === 'Home' || event.key === 'End') {
            follow();
          }
        }}
        onMouseUp={follow}
        onBlur={() => {
          setTyped(undefined);
          setClosed(true);
          // References typed or pasted as text become chips once the field is left.
          if (field.current !== null) render(field.current, value, choices);
        }}
        onPaste={(event) => {
          event.preventDefault();
          const text = event.clipboardData.getData('text/plain').replace(/[\r\n]+/g, ' ');
          // Plain text only: the field holds nothing but text and its chips.
          const range = window.getSelection()?.getRangeAt(0);
          if (range === undefined || field.current?.contains(range.startContainer) !== true) return;
          range.deleteContents();
          const node = document.createTextNode(text);
          range.insertNode(node);
          range.setStartAfter(node);
          range.collapse(true);
          emit();
          follow();
        }}
        onDrop={(event) => {
          event.preventDefault();
        }}
      />
      {openAt === undefined ? null : (
        <ul className="expression-suggestions reference-choices" id={listId} role="listbox">
          {listed.length === 0 ? (
            <li className="empty" role="presentation">
              {t('formEditor.chipNothing', { name: openAt.name })}
            </li>
          ) : (
            listed.map((choice, index) => (
              <li
                key={`${choice.kind}.${choice.name}`}
                id={`${listId}-${String(index)}`}
                role="option"
                aria-selected={index === active}
                className={index === active ? 'is-active' : undefined}
                onMouseDown={(event) => {
                  // Keeps the caret in the field.
                  event.preventDefault();
                  insert(choice, openAt);
                }}
              >
                <span className="truncate">
                  {choice.kind === 'paths' ? `paths.${choice.name}` : choice.label}
                </span>
                <span className="expression-suggestion-hint">
                  {choice.kind === 'paths' ? choice.label : choice.name}
                </span>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
