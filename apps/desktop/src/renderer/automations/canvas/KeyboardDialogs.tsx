import { useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { t } from '../../../shared/i18n/translate.js';
import { Dialog } from '../../shell/Dialog.js';
import { listKey, useActiveInView } from '../../shell/list-navigation.js';
import type { NewBlock } from './flow-document.js';

/** What can be added: a block, or a note, which joins nothing. */
export type AddChoice = NewBlock | { readonly kind: 'note' };

export interface LibraryChoice {
  readonly choice: AddChoice;
  readonly label: string;
  /** Drawn beside the label in menus. */
  readonly icon?: ReactNode;
  /** The tool's category, which the canvas menu lists tools under. */
  readonly group?: string;
}

interface SearchItem {
  readonly key: string;
  readonly label: string;
  readonly icon?: ReactNode;
}

/**
 * A search field over a list of choices, which the keyboard moves through without leaving the
 * field, as in the command palette: the arrows move, Enter takes the current choice.
 */
function SearchList({
  value,
  label,
  count,
  items,
  testId,
  onChange,
  onPick,
}: {
  readonly value: string;
  readonly label: string;
  /** Read out as the list narrows, such as "3 blocks". */
  readonly count: string;
  readonly items: readonly SearchItem[];
  readonly testId: string;
  readonly onChange: (value: string) => void;
  readonly onPick: (key: string) => void;
}) {
  const id = useId();
  const list = useRef<HTMLUListElement>(null);
  const [active, setActive] = useState(0);
  const current = items[Math.min(active, items.length - 1)];
  const optionId = (key: string): string => `${id}-${key}`;
  useActiveInView(list, current === undefined ? undefined : optionId(current.key));
  return (
    <>
      <div className="field">
        <label className="field-label" htmlFor={id}>
          {label}
        </label>
        <input
          id={id}
          type="search"
          value={value}
          autoFocus
          role="combobox"
          aria-expanded="true"
          aria-controls={`${id}-list`}
          {...(current === undefined ? {} : { 'aria-activedescendant': optionId(current.key) })}
          onChange={(event) => {
            onChange(event.target.value);
            setActive(0);
          }}
          onKeyDown={(event) => {
            const result = listKey(event.key, active, items.length);
            if (result === undefined || result.kind === 'close') return;
            event.preventDefault();
            if (result.kind === 'move') setActive(result.index);
            else if (current !== undefined) onPick(current.key);
          }}
        />
      </div>
      <p className="muted" aria-live="polite">
        {count}
      </p>
      <ul
        ref={list}
        className="choice-list"
        id={`${id}-list`}
        role="listbox"
        aria-label={label}
        data-testid={testId}
      >
        {items.map((item) => (
          <li key={item.key} role="presentation">
            <button
              type="button"
              id={optionId(item.key)}
              role="option"
              tabIndex={-1}
              aria-selected={item === current}
              className={item === current ? 'is-active' : undefined}
              onClick={() => {
                onPick(item.key);
              }}
            >
              {item.icon}
              <span className="truncate">{item.label}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

export function matches(text: string, filter: string): boolean {
  return text.toLowerCase().includes(filter.trim().toLowerCase());
}

/** The library in a dialog: what to add after the focused block, or where the canvas was clicked. */
export function AddDialog({
  title,
  choices,
  onPick,
  onClose,
}: {
  readonly title: string;
  readonly choices: readonly LibraryChoice[];
  readonly onPick: (choice: AddChoice) => void;
  readonly onClose: () => void;
}) {
  const [filter, setFilter] = useState('');
  const shown = choices.filter(({ label }) => matches(label, filter));
  const keyOf = (choice: AddChoice): string =>
    choice.kind === 'run'
      ? `run:${choice.tool}`
      : choice.kind === 'run-automation'
        ? `automation:${choice.automation}`
        : choice.kind;
  return (
    <Dialog title={title} onClose={onClose}>
      <SearchList
        value={filter}
        label={t('canvas.findBlock')}
        count={t('canvas.choiceCount', { count: shown.length })}
        items={shown.map(({ choice, label, icon }) => ({
          key: keyOf(choice),
          label,
          ...(icon === undefined ? {} : { icon }),
        }))}
        testId="add-choices"
        onChange={setFilter}
        onPick={(key) => {
          const picked = shown.find(({ choice }) => keyOf(choice) === key);
          if (picked !== undefined) onPick(picked.choice);
        }}
      />
      <div className="dialog-actions">
        <button type="button" onClick={onClose}>
          {t('form.cancel')}
        </button>
      </div>
    </Dialog>
  );
}

export interface OutputChoice {
  readonly id: string;
  readonly label: string;
  /** Where it leads now, in words, or undefined when it leads nowhere. */
  readonly now?: string | undefined;
}

/** Connecting from the keyboard: an output first, then a block that can follow it. */
export function ConnectDialog({
  sourceName,
  outputs,
  targetsOf,
  onConnect,
  onClose,
}: {
  readonly sourceName: string;
  readonly outputs: readonly OutputChoice[];
  readonly targetsOf: (output: string) => readonly { readonly id: string; readonly name: string }[];
  readonly onConnect: (output: string, target: string) => void;
  readonly onClose: () => void;
}) {
  const [only] = outputs.length === 1 ? outputs : [];
  const [output, setOutput] = useState<OutputChoice | undefined>(only);
  const [filter, setFilter] = useState('');
  const targets =
    output === undefined ? [] : targetsOf(output.id).filter(({ name }) => matches(name, filter));
  return (
    <Dialog
      title={
        output === undefined
          ? t('canvas.connectTitle', { name: sourceName })
          : t('canvas.connectTo', { name: sourceName, output: output.label })
      }
      onClose={onClose}
    >
      {output === undefined ? (
        <ul className="choice-list" data-testid="connect-outputs">
          {outputs.map((choice) => (
            <li key={choice.id}>
              <button
                type="button"
                autoFocus={choice === outputs[0]}
                onClick={() => {
                  setOutput(choice);
                }}
              >
                {choice.label}
                <span className="muted"> · {choice.now ?? t('canvas.notConnected')}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <SearchList
          value={filter}
          label={t('canvas.findBlock')}
          count={t('canvas.targetCount', { count: targets.length })}
          items={targets.map(({ id, name }) => ({ key: id, label: name }))}
          testId="connect-targets"
          onChange={setFilter}
          onPick={(target) => {
            onConnect(output.id, target);
          }}
        />
      )}
      <div className="dialog-actions">
        <button type="button" onClick={onClose}>
          {t('form.cancel')}
        </button>
      </div>
    </Dialog>
  );
}
