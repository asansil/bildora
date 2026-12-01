import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, MouseEvent } from 'react';
import { Ellipsis } from 'lucide-react';
import { t } from '../../shared/i18n/translate.js';
import { ContextMenu } from '../shell/ContextMenu.js';

export type RowAction = 'duplicate' | 'up' | 'down' | 'delete';

/** What a list does to its items for each row action; the rows hook keeps the open row and focus. */
export interface RowActions {
  readonly duplicate: (index: number) => void;
  readonly move: (index: number, step: -1 | 1) => void;
  readonly remove: (index: number) => void;
}

/**
 * Rows that open one at a time, with Duplicate, Move up, Move down and Delete in each row's
 * right-click menu and on the same keys of the focused row. The list keeps its items; this keeps
 * which row is open, the menu and where focus goes after a change.
 */
export function useEditableRows(
  count: number,
  actions: RowActions,
  /** Rows that show everything already: a click opens the menu rather than the row. */
  { opens = true }: { readonly opens?: boolean } = {},
) {
  const [open, setOpen] = useState<number>();
  const [menu, setMenu] = useState<{ index: number; x: number; y: number }>();
  const rows = useRef<(HTMLButtonElement | null)[]>([]);
  // The row to focus once the list has drawn its new order.
  const focusNext = useRef<number>(undefined);

  useEffect(() => {
    if (focusNext.current !== undefined) {
      rows.current[focusNext.current]?.focus();
      focusNext.current = undefined;
    }
  });

  function act(action: RowAction, index: number): void {
    const last = count - 1;
    let target: number;
    if (action === 'duplicate') {
      actions.duplicate(index);
      target = index + 1;
    } else if (action === 'up' || action === 'down') {
      const step = action === 'up' ? -1 : 1;
      if (index + step < 0 || index + step > last) return;
      actions.move(index, step);
      target = index + step;
      if (open === index) setOpen(target);
      else if (open === target) setOpen(index);
    } else {
      actions.remove(index);
      target = Math.min(index, last - 1);
      if (open === index) setOpen(undefined);
      else if (open !== undefined && open > index) setOpen(open - 1);
    }
    focusNext.current = target;
  }

  /** Opens a row just added at `index` and moves focus to it. */
  function opened(index: number): void {
    setOpen(index);
    focusNext.current = index;
  }

  /** Opens a row without moving focus, for something else to focus inside it. */
  function show(index: number): void {
    setOpen(index);
  }

  function menuUnder(index: number, button: HTMLButtonElement): void {
    const box = button.getBoundingClientRect();
    setMenu({ index, x: box.left, y: box.bottom });
  }

  /** What the row button of item `index` needs: its ref, open state and handlers. */
  function rowProps(index: number, detailsId: string) {
    const isOpen = open === index;
    return {
      ref: (element: HTMLButtonElement | null) => {
        rows.current[index] = element;
      },
      type: 'button' as const,
      ...(opens
        ? { 'aria-expanded': isOpen, 'aria-controls': isOpen ? detailsId : undefined }
        : { 'aria-haspopup': 'menu' as const }),
      onClick: (event: MouseEvent<HTMLButtonElement>) => {
        if (opens) setOpen(isOpen ? undefined : index);
        else menuUnder(index, event.currentTarget);
      },
      onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
        const action: RowAction | undefined =
          event.ctrlKey && !event.altKey && event.key.toLowerCase() === 'd'
            ? 'duplicate'
            : event.altKey && event.key === 'ArrowUp'
              ? 'up'
              : event.altKey && event.key === 'ArrowDown'
                ? 'down'
                : event.key === 'Delete' && !event.ctrlKey && !event.altKey
                  ? 'delete'
                  : undefined;
        if (action !== undefined) {
          event.preventDefault();
          act(action, index);
        }
      },
      onContextMenu: (event: MouseEvent<HTMLButtonElement>) => {
        event.preventDefault();
        // The menu key gives no pointer position: open it under the row then.
        if (event.clientX === 0 && event.clientY === 0) menuUnder(index, event.currentTarget);
        else setMenu({ index, x: event.clientX, y: event.clientY });
      },
    };
  }

  /**
   * The ⋯ button beside row `index`, which opens the same menu as a right-click, under itself. A
   * row that opens on a click needs it to show the menu is there at all.
   */
  function moreButton(index: number, name: string) {
    const label = t('formEditor.rowMore', { name });
    return (
      <button
        type="button"
        className="icon-button row-more"
        aria-label={label}
        aria-haspopup="menu"
        title={t('canvas.moreActions')}
        onClick={(event) => {
          menuUnder(index, event.currentTarget);
        }}
      >
        <Ellipsis className="icon" aria-hidden="true" />
      </button>
    );
  }

  /** The open row's right-click menu, named by `label`, or nothing. */
  function rowMenu(label: (index: number) => string) {
    if (menu === undefined || menu.index >= count) return null;
    return (
      <ContextMenu<RowAction>
        x={menu.x}
        y={menu.y}
        label={label(menu.index)}
        items={[
          { label: t('menu.duplicate'), action: 'duplicate', shortcut: 'Ctrl+D' },
          'separator',
          {
            label: t('formEditor.moveUp'),
            action: 'up',
            shortcut: 'Alt+↑',
            disabled: menu.index === 0,
          },
          {
            label: t('formEditor.moveDown'),
            action: 'down',
            shortcut: 'Alt+↓',
            disabled: menu.index === count - 1,
          },
          'separator',
          { label: t('formEditor.delete'), action: 'delete', shortcut: 'Del', danger: true },
        ]}
        onAction={(action) => {
          setMenu(undefined);
          act(action, menu.index);
        }}
        onClose={() => {
          setMenu(undefined);
          rows.current[menu.index]?.focus();
        }}
      />
    );
  }

  return { open, opened, show, rowProps, rowMenu, moreButton };
}
