import { useState } from 'react';
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import type { MenuEntry } from '../../shell/menu-model.js';
import { blockMenuItems } from './value-menu.js';
import type { ValueChoice } from './values.js';

/** A menu to open at a point of the window. */
export interface PointMenu {
  readonly x: number;
  readonly y: number;
  readonly label: string;
  readonly items: readonly MenuEntry[];
}

interface Line {
  readonly from: { readonly x: number; readonly y: number };
  readonly to: { readonly x: number; readonly y: number };
}

/** The canvas node of the block under a point of the window, with the block's id. */
function nodeAt(x: number, y: number): { readonly id: string; readonly node: Element } | undefined {
  for (const element of document.elementsFromPoint(x, y)) {
    const node = element.closest('.react-flow__node');
    const id = node?.getAttribute('data-id');
    const kind = node?.classList;
    if (
      id !== null &&
      id !== undefined &&
      node !== null &&
      (kind?.contains('react-flow__node-block') === true ||
        kind?.contains('react-flow__node-loop') === true)
    ) {
      return { id, node };
    }
  }
  return undefined;
}

const WHIP_TARGET = 'is-whip-target';

export interface WhipStart {
  /** What the field can read, each marked by whether it fits. */
  readonly choices: readonly ValueChoice[];
  /** Names the menu that opens where it lands. */
  readonly label: string;
  readonly pick: (choice: ValueChoice) => void;
}

/**
 * A pick-whip: dragged from a field's button onto a block, it marks blocks with a value that fits
 * on the way, and where it is let go opens that block's menu of values through `showMenu`. Render
 * `line` while it is dragged.
 */
export function usePickWhip(showMenu: (menu: PointMenu) => void): {
  readonly start: (event: ReactPointerEvent<HTMLElement>, whip: WhipStart) => void;
  readonly line: ReactNode;
} {
  const [line, setLine] = useState<Line | undefined>();

  function start(event: ReactPointerEvent<HTMLElement>, { choices, label, pick }: WhipStart): void {
    if (event.button !== 0) return;
    event.preventDefault();
    const from = { x: event.clientX, y: event.clientY };
    setLine({ from, to: from });
    /** The block under the tip, highlighted because one of its values fits the field. */
    let marked: Element | undefined;
    const mark = (node: Element | undefined): void => {
      if (node === marked) return;
      marked?.classList.remove(WHIP_TARGET);
      node?.classList.add(WHIP_TARGET);
      marked = node;
    };
    const move = (moved: PointerEvent): void => {
      setLine((current) =>
        current === undefined
          ? undefined
          : { ...current, to: { x: moved.clientX, y: moved.clientY } },
      );
      const under = nodeAt(moved.clientX, moved.clientY);
      const fits =
        under !== undefined &&
        choices.some(
          (choice) =>
            choice.block === under.id &&
            (choice.group === 'setting' || choice.group === 'result' || choice.group === 'loop'),
        );
      mark(fits ? under.node : undefined);
    };
    const stop = (): void => {
      mark(undefined);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('keydown', cancel);
      setLine(undefined);
    };
    const up = (released: PointerEvent): void => {
      stop();
      const target = nodeAt(released.clientX, released.clientY)?.id;
      if (target === undefined) return;
      showMenu({
        x: released.clientX,
        y: released.clientY,
        label,
        items: blockMenuItems(choices, target, pick),
      });
    };
    const cancel = (key: KeyboardEvent): void => {
      if (key.key === 'Escape') stop();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('keydown', cancel);
  }

  return {
    start,
    line:
      line === undefined ? null : (
        <svg className="pick-whip-line" aria-hidden="true">
          <line x1={line.from.x} y1={line.from.y} x2={line.to.x} y2={line.to.y} />
          <circle cx={line.to.x} cy={line.to.y} r={4} />
        </svg>
      ),
  };
}
