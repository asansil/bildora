import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from 'lucide-react';
import { useRef } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';

const KEY_STEP = 16;
/** How far the pointer moves on the fold handle before a press counts as a drag, not a click. */
const DRAG_SLOP = 3;

interface PanelResizerProps {
  /** The panel's width, or its height when `orientation` is horizontal. */
  readonly value: number;
  readonly min: number;
  readonly max: number;
  /** What a double-click puts back. */
  readonly initial: number;
  /** `vertical` splits columns and changes a width; `horizontal` splits rows and changes a height. */
  readonly orientation?: 'vertical' | 'horizontal';
  /** For a panel to the right of the handle or below it, which grows as the handle moves away. */
  readonly invert?: boolean;
  readonly label: string;
  readonly onResize: (value: number) => void;
  /** Called once a change is finished, so that it is stored only then. */
  readonly onCommit: (value: number) => void;
  /** Whether the panel is folded away. Only used with `onFold`. */
  readonly folded?: boolean;
  /**
   * Makes the panel foldable: a handle in the middle of the line folds and opens it, dragging the
   * line past half the smallest size folds it, and dragging a folded line out opens it again.
   */
  readonly onFold?: (folded: boolean) => void;
  readonly foldLabel?: string;
  readonly unfoldLabel?: string;
}

/** The line beside a panel, for the pointer and for the arrow keys, with an optional fold handle. */
export function PanelResizer({
  value,
  min,
  max,
  initial,
  orientation = 'vertical',
  invert = false,
  label,
  onResize,
  onCommit,
  folded: foldedProp = false,
  onFold,
  foldLabel,
  unfoldLabel,
}: PanelResizerProps) {
  // The end of a drag can arrive before the last move is drawn, so `value` may be behind it.
  const drag = useRef<
    | {
        readonly start: number;
        readonly startValue: number;
        latest: number;
        folded: boolean;
        /** Whether the pointer has moved far enough to resize. A press on the line always has. */
        moving: boolean;
      }
    | undefined
  >(undefined);
  // A press on the handle that turned into a drag must not also fold the panel when it ends.
  const dragged = useRef(false);
  const vertical = orientation === 'vertical';
  const sign = invert ? -1 : 1;
  const foldable = onFold !== undefined;
  const folded = foldable && foldedProp;

  function clamped(size: number): number {
    return Math.min(max, Math.max(min, Math.round(size)));
  }

  function fold(next: boolean): void {
    if (onFold !== undefined) onFold(next);
  }

  function onPointerDown(event: PointerEvent<HTMLElement>, onHandle = false): void {
    if (event.button !== 0) return;
    if (!onHandle) event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const start = vertical ? event.clientX : event.clientY;
    drag.current = {
      start,
      startValue: folded ? 0 : value,
      latest: value,
      folded,
      moving: !onHandle,
    };
    dragged.current = false;
  }

  function onPointerMove(event: PointerEvent): void {
    const current = drag.current;
    if (current === undefined) return;
    const moved = (vertical ? event.clientX : event.clientY) - current.start;
    if (!current.moving) {
      // The handle sits on the line, so pulling it resizes as the line does.
      if (Math.abs(moved) < DRAG_SLOP) return;
      current.moving = true;
      dragged.current = true;
    }
    const size = current.startValue + sign * moved;
    // Past half the smallest size the panel folds, and a folded one opens once dragged that far.
    const shouldFold = foldable && size < min / 2;
    if (shouldFold !== current.folded) {
      current.folded = shouldFold;
      // A panel folded by dragging opens again at the size it had before the drag.
      if (shouldFold && current.startValue > 0) onResize(current.startValue);
      fold(shouldFold);
    }
    if (!shouldFold) {
      current.latest = clamped(size);
      onResize(current.latest);
    }
  }

  function onPointerUp(): void {
    const current = drag.current;
    if (current === undefined) return;
    drag.current = undefined;
    if (current.moving && !current.folded) onCommit(current.latest);
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (foldable && event.key === 'Enter') {
      event.preventDefault();
      fold(!folded);
      return;
    }
    // The arrows move the handle, so a panel on the far side grows as it moves towards it.
    const steps: Record<string, number> = vertical
      ? { ArrowLeft: -1, ArrowRight: 1 }
      : { ArrowUp: -1, ArrowDown: 1 };
    const step = steps[event.key];
    const target =
      step === undefined
        ? event.key === 'Home'
          ? min
          : event.key === 'End'
            ? max
            : undefined
        : value + sign * step * KEY_STEP;
    if (target !== undefined) {
      event.preventDefault();
      const next = clamped(target);
      if (folded) fold(false);
      onResize(next);
      onCommit(next);
    }
  }

  // The panel lies before the line (left or above) unless `invert`; the handle points towards it.
  const towardsPanel = vertical
    ? invert
      ? ChevronRight
      : ChevronLeft
    : invert
      ? ChevronDown
      : ChevronUp;
  const awayFromPanel = vertical
    ? invert
      ? ChevronLeft
      : ChevronRight
    : invert
      ? ChevronUp
      : ChevronDown;
  const Arrow = folded ? awayFromPanel : towardsPanel;
  const handleLabel = folded ? unfoldLabel : foldLabel;

  return (
    <div
      className={`panel-divider${folded ? ' is-folded' : ''}`}
      data-orientation={orientation}
      data-panel={invert ? 'after' : 'before'}
    >
      <div
        className="panel-resizer"
        role="separator"
        aria-orientation={orientation}
        aria-label={label}
        aria-valuemin={foldable ? 0 : min}
        aria-valuemax={max}
        aria-valuenow={folded ? 0 : value}
        tabIndex={0}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onKeyDown={onKeyDown}
        onDoubleClick={() => {
          if (folded) fold(false);
          onResize(initial);
          onCommit(initial);
        }}
      />
      {foldable ? (
        // Enter on the line does the same from the keyboard, so the handle takes no Tab stop.
        <button
          type="button"
          className="panel-fold"
          tabIndex={-1}
          aria-label={handleLabel}
          title={handleLabel}
          aria-expanded={!folded}
          onPointerDown={(event) => {
            onPointerDown(event, true);
          }}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onClick={() => {
            if (dragged.current) dragged.current = false;
            else fold(!folded);
          }}
        >
          <Arrow className="icon" aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
