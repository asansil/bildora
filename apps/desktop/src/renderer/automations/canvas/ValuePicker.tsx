import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { ChevronDown, Crosshair } from 'lucide-react';
import { t } from '../../../shared/i18n/translate.js';
import { listKey, useActiveInView } from '../../shell/list-navigation.js';
import { choiceKind } from './values.js';
import type { ValueChoice } from './values.js';

/** As tall as the list may grow, in pixels, as the stylesheet caps it. */
const LIST_HEIGHT = 300;

type Row =
  | { readonly kind: 'group'; readonly key: string; readonly title: string }
  | { readonly kind: 'section'; readonly key: string; readonly title: string }
  | { readonly kind: 'option'; readonly key: string; readonly choice: ValueChoice };

const SECTIONS = [
  ['setting', 'canvas.dropSettings'],
  ['result', 'canvas.dropResults'],
  ['loop', 'canvas.dropRound'],
] as const;

/**
 * The choices as the list shows them: the run folder, the inputs, then each block with its
 * settings, results and round values under their own titles, as the pick-whip's menu shows a block.
 */
function rowsOf(
  choices: readonly ValueChoice[],
  nameOf: (id: string) => string,
  query: string,
): Row[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (choice: ValueChoice): boolean => {
    const text = [
      choice.block === undefined ? '' : nameOf(choice.block),
      choice.label,
      choice.field ?? '',
    ]
      .join(' ')
      .toLowerCase();
    return words.every((word) => text.includes(word));
  };
  const shown = choices.filter(matches);
  const option = (choice: ValueChoice): Row => ({
    kind: 'option',
    key: choice.expression,
    choice,
  });
  const rows: Row[] = shown.filter(({ group }) => group === 'run').map(option);
  const inputs = shown.filter(({ group }) => group === 'input');
  if (inputs.length > 0) {
    rows.push(
      { kind: 'group', key: 'inputs', title: t('canvas.linkInputs') },
      ...inputs.map(option),
    );
  }
  const blocks = [
    ...new Set(
      shown.flatMap(({ block, group }) =>
        group === 'input' || block === undefined ? [] : [block],
      ),
    ),
  ];
  for (const block of blocks) {
    rows.push({ kind: 'group', key: `block:${block}`, title: nameOf(block) });
    for (const [group, title] of SECTIONS) {
      const items = shown.filter((choice) => choice.block === block && choice.group === group);
      if (items.length === 0) continue;
      rows.push(
        { kind: 'section', key: `${block}:${group}`, title: t(title) },
        ...items.map(option),
      );
    }
  }
  return rows;
}

export interface ValuePickerProps {
  readonly label: string;
  readonly choices: readonly ValueChoice[];
  /** What the field shows while it is not being typed in. */
  readonly text: string;
  readonly nameOf: (id: string) => string;
  /** Called with a choice from the list. */
  readonly onPick: (choice: ValueChoice) => void;
  /** Called with what follows `=` when the person writes an expression instead. */
  readonly onExpression: (expression: string) => void;
  /** Starts dragging the pick-whip beside the field. */
  readonly onWhip: (event: ReactPointerEvent<HTMLElement>) => void;
  /** Opens the values to link to from the keyboard, where the pick-whip cannot be dragged. */
  readonly onWhipKey: (at: { readonly x: number; readonly y: number }) => void;
}

/**
 * A value to read, chosen from a list that narrows as the person types, from the pick-whip beside
 * it, or written after `=` as an expression.
 */
export function ValuePicker({
  label,
  choices,
  text,
  nameOf,
  onPick,
  onExpression,
  onWhip,
  onWhipKey,
}: ValuePickerProps) {
  const id = useId();
  const listId = `${id}-list`;
  const input = useRef<HTMLInputElement>(null);
  const anchor = useRef<HTMLDivElement>(null);
  /** What is typed, while the person types; undefined shows `text`. */
  const [query, setQuery] = useState<string | undefined>();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [above, setAbove] = useState(false);

  const typing = query !== undefined && query.trimStart().startsWith('=');
  const rows = open && !typing ? rowsOf(choices, nameOf, query ?? '') : [];
  const options = rows.flatMap((row) =>
    row.kind === 'option' && row.choice.fits ? [row.choice] : [],
  );
  const showing = rows.length > 0;
  const current = options[Math.min(active, options.length - 1)];

  useLayoutEffect(() => {
    const box = anchor.current?.getBoundingClientRect();
    if (!showing || box === undefined) return;
    const room = window.innerHeight - box.bottom;
    setAbove(room < LIST_HEIGHT && box.top > room);
  }, [showing]);

  const close = (): void => {
    setOpen(false);
    setQuery(undefined);
  };
  const pick = (choice: ValueChoice): void => {
    close();
    onPick(choice);
  };
  const commitTyped = (): void => {
    const expression = (query ?? '').trimStart().slice(1).trim();
    close();
    if (expression !== '') onExpression(expression);
  };
  const optionId = (choice: ValueChoice): string => `${listId}-${String(options.indexOf(choice))}`;
  useActiveInView(anchor, showing && current !== undefined ? optionId(current) : undefined);

  return (
    <div className="value-field" data-testid="value-picker">
      <div className="field">
        <label className="field-label" htmlFor={id}>
          {label}
        </label>
        <div className="value-picker-anchor" ref={anchor}>
          <div className="field-row value-picker-row">
            <input
              ref={input}
              id={id}
              className={typing ? 'expression-input value-picker-input' : 'value-picker-input'}
              value={query ?? text}
              spellCheck={false}
              autoComplete="off"
              role="combobox"
              aria-expanded={showing}
              aria-controls={listId}
              aria-autocomplete="list"
              {...(showing && current !== undefined
                ? { 'aria-activedescendant': optionId(current) }
                : {})}
              onChange={(event) => {
                setQuery(event.target.value);
                setOpen(true);
                setActive(0);
              }}
              onClick={() => {
                if (!open) {
                  setOpen(true);
                  setActive(0);
                }
              }}
              onBlur={() => {
                if (typing) commitTyped();
                else close();
              }}
              onKeyDown={(event) => {
                if (!showing && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
                  event.preventDefault();
                  setOpen(true);
                  setActive(0);
                  return;
                }
                if (typing && event.key === 'Enter') {
                  event.preventDefault();
                  commitTyped();
                  return;
                }
                // Tab completes only what was typed, so tabbing through a field never changes it.
                const result = listKey(event.key, active, showing ? options.length : 0, {
                  tabAccepts: query !== undefined,
                });
                if (result?.kind === 'move') {
                  event.preventDefault();
                  setActive(result.index);
                } else if (result?.kind === 'accept' && current !== undefined) {
                  event.preventDefault();
                  pick(current);
                } else if (result?.kind === 'close' && (open || query !== undefined)) {
                  event.preventDefault();
                  event.stopPropagation();
                  close();
                }
              }}
            />
            <button
              type="button"
              className="value-picker-toggle"
              tabIndex={-1}
              aria-hidden="true"
              onMouseDown={(event) => {
                // Keeps the caret in the field.
                event.preventDefault();
                input.current?.focus();
                if (open) close();
                else {
                  setOpen(true);
                  setActive(0);
                }
              }}
            >
              <ChevronDown className="icon" aria-hidden="true" />
            </button>
          </div>
          {showing ? (
            <ul
              className={`expression-suggestions value-picker-list${above ? ' is-above' : ''}`}
              id={listId}
              role="listbox"
              aria-label={label}
            >
              {rows.map((row) => {
                if (row.kind !== 'option') {
                  return (
                    <li
                      key={row.key}
                      role="presentation"
                      className={row.kind === 'group' ? 'value-picker-group' : 'menu-section-title'}
                    >
                      {row.title}
                    </li>
                  );
                }
                const { choice } = row;
                const isActive = choice === current;
                return (
                  <li
                    key={row.key}
                    id={choice.fits ? optionId(choice) : undefined}
                    role="option"
                    aria-label={`${choice.field ?? choice.label}, ${choiceKind(choice)}`}
                    aria-selected={isActive}
                    aria-disabled={choice.fits ? undefined : true}
                    className={[
                      isActive ? 'is-active' : '',
                      choice.field === undefined ? '' : 'is-nested',
                      choice.fits ? '' : 'is-disabled',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    onMouseDown={(event) => {
                      event.preventDefault();
                      if (choice.fits) pick(choice);
                    }}
                  >
                    <span className="value-picker-label">{choice.field ?? choice.label}</span>
                    <span className="expression-suggestion-hint">{choiceKind(choice)}</span>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      </div>
      <button
        type="button"
        className="pick-whip"
        aria-label={t('canvas.pickWhip', { label })}
        title={t('canvas.pickWhip', { label })}
        onPointerDown={onWhip}
        onClick={(event) => {
          // From the keyboard, a menu offers the same values.
          if (event.detail === 0) {
            const box = event.currentTarget.getBoundingClientRect();
            onWhipKey({ x: box.left, y: box.bottom });
          }
        }}
      >
        <Crosshair className="icon" aria-hidden="true" />
      </button>
    </div>
  );
}
