import { useLayoutEffect } from 'react';
import type { RefObject } from 'react';

/** What a key does to a list of choices that follows the keyboard. */
export type ListKeyResult =
  | { readonly kind: 'move'; readonly index: number }
  | { readonly kind: 'accept' }
  | { readonly kind: 'close' };

export interface ListKeyOptions {
  /** Tab takes the current choice, as in a field that completes what is typed. */
  readonly tabAccepts?: boolean;
}

/**
 * The keys every list of choices shares, so the command palette, the suggestions of a field and
 * the block search all answer the same way: the arrows move and wrap around, Enter takes the
 * current choice, and Escape closes the list before anything around it. Every such list sits under
 * a text field, so Home, End and every other key stay with the field.
 */
export function listKey(
  key: string,
  active: number,
  count: number,
  { tabAccepts = false }: ListKeyOptions = {},
): ListKeyResult | undefined {
  if (key === 'Escape') return { kind: 'close' };
  if (count === 0) return undefined;
  const current = Math.min(Math.max(active, 0), count - 1);
  switch (key) {
    case 'ArrowDown':
      return { kind: 'move', index: (current + 1) % count };
    case 'ArrowUp':
      return { kind: 'move', index: (current - 1 + count) % count };
    case 'Enter':
      return { kind: 'accept' };
    case 'Tab':
      return tabAccepts ? { kind: 'accept' } : undefined;
    default:
      return undefined;
  }
}

/** Keeps the current choice of a list in view as the keyboard moves through a long list. */
export function useActiveInView(
  list: RefObject<HTMLElement | null>,
  activeId: string | undefined,
): void {
  useLayoutEffect(() => {
    if (activeId === undefined) return;
    const item = list.current?.ownerDocument.getElementById(activeId);
    item?.scrollIntoView({ block: 'nearest' });
  }, [list, activeId]);
}
