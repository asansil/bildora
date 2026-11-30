import { useState } from 'react';
import type { ReactNode } from 'react';
import { Crosshair } from 'lucide-react';
import { t } from '../../../shared/i18n/translate.js';
import { ContextMenu } from '../../shell/ContextMenu.js';
import { usePickWhip } from './pick-whip.js';
import type { PointMenu } from './pick-whip.js';
import { linkMenuItems } from './value-menu.js';
import type { ValueChoice } from './values.js';

export interface PickWhipButtonProps {
  /** The field it links, as people read it. */
  readonly label: string;
  /** What the field can read, each marked by whether it fits. */
  readonly choices: readonly ValueChoice[];
  readonly nameOf: (id: string) => string;
  readonly onPick: (choice: ValueChoice) => void;
}

/**
 * A field's pick-whip, with its own menus: dragged onto a block it offers that block's values, and
 * from the keyboard it opens the list of every value.
 */
export function PickWhipButton({ label, choices, nameOf, onPick }: PickWhipButtonProps) {
  const [menu, setMenu] = useState<PointMenu | undefined>();
  const whip = usePickWhip(setMenu);
  const menuLabel = t('canvas.fieldMenu', { label });
  return (
    <>
      <button
        type="button"
        className="pick-whip"
        aria-label={t('canvas.pickWhip', { label })}
        title={t('canvas.pickWhip', { label })}
        onPointerDown={(event) => {
          whip.start(event, { choices, label: menuLabel, pick: onPick });
        }}
        onClick={(event) => {
          if (event.detail === 0) {
            const box = event.currentTarget.getBoundingClientRect();
            setMenu({
              x: box.left,
              y: box.bottom,
              label: menuLabel,
              items: linkMenuItems(choices, nameOf, onPick),
            });
          }
        }}
      >
        <Crosshair className="icon" aria-hidden="true" />
      </button>
      {menu === undefined ? null : (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          label={menu.label}
          items={menu.items}
          onClose={() => {
            setMenu(undefined);
          }}
        />
      )}
      {whip.line}
    </>
  );
}

/** A field with its pick-whip on its right. */
export function WithPickWhip({
  children,
  ...button
}: PickWhipButtonProps & { readonly children: ReactNode }) {
  return (
    <div className="value-field">
      {children}
      <PickWhipButton {...button} />
    </div>
  );
}
