import { useRef } from 'react';
import type { KeyboardEvent } from 'react';

export interface SubTab<Key extends string> {
  readonly key: Key;
  readonly label: string;
}

interface SubTabsProps<Key extends string> {
  readonly tabs: readonly SubTab<Key>[];
  readonly selected: Key;
  readonly label: string;
  readonly className?: string;
  /** Gives each tab the id `<idPrefix>-<key>`, for its panel's `aria-labelledby`. */
  readonly idPrefix?: string;
  /** The panel the tabs show, for `aria-controls`. */
  readonly panelId?: string;
  /** Gives each tab the test id `<testIdPrefix><key>`. */
  readonly testIdPrefix?: string;
  readonly onSelect: (key: Key) => void;
}

/**
 * Tabs inside a panel, such as the lower panel's and the block panel's. One Tab stop: the arrow
 * keys, Home and End move between the tabs and choose them, as the work area's tabs do.
 */
export function SubTabs<Key extends string>({
  tabs,
  selected,
  label,
  className,
  idPrefix,
  panelId,
  testIdPrefix,
  onSelect,
}: SubTabsProps<Key>) {
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);

  function onKeyDown(event: KeyboardEvent, index: number): void {
    const last = tabs.length - 1;
    const next =
      event.key === 'ArrowRight'
        ? index === last
          ? 0
          : index + 1
        : event.key === 'ArrowLeft'
          ? index === 0
            ? last
            : index - 1
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : undefined;
    const tab = next === undefined ? undefined : tabs[next];
    if (next === undefined || tab === undefined) return;
    event.preventDefault();
    onSelect(tab.key);
    buttons.current[next]?.focus();
  }

  return (
    <div className={`subtabs ${className ?? ''}`} role="tablist" aria-label={label}>
      {tabs.map((tab, index) => (
        <button
          key={tab.key}
          ref={(element) => {
            buttons.current[index] = element;
          }}
          type="button"
          role="tab"
          {...(idPrefix === undefined ? {} : { id: `${idPrefix}-${tab.key}` })}
          {...(panelId === undefined ? {} : { 'aria-controls': panelId })}
          {...(testIdPrefix === undefined ? {} : { 'data-testid': `${testIdPrefix}${tab.key}` })}
          aria-selected={tab.key === selected}
          tabIndex={tab.key === selected ? 0 : -1}
          onClick={() => {
            onSelect(tab.key);
          }}
          onKeyDown={(event) => {
            onKeyDown(event, index);
          }}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}
