import type { HTMLAttributes, ReactNode } from 'react';

/**
 * The header of the panel beside the canvas: what is chosen, by its icon tile, its name in large
 * type and a chip saying what it is, with its actions at the right. Blocks, notes, groups, a
 * selection and a block in a run all open with it, so the panel always starts the same way.
 */
export function ItemCard({
  icon,
  name,
  kind,
  actions,
  nameProps,
}: {
  readonly icon: ReactNode;
  readonly name: ReactNode;
  readonly kind?: ReactNode;
  readonly actions?: ReactNode;
  readonly nameProps?: HTMLAttributes<HTMLHeadingElement> & { readonly 'data-testid'?: string };
}) {
  return (
    <header className="block-card">
      {icon}
      <div className="block-card-text">
        <h2 className="block-settings-name truncate" {...nameProps}>
          {name}
        </h2>
        {kind === undefined ? null : <span className="block-card-kind truncate">{kind}</span>}
      </div>
      {actions === undefined ? null : <div className="block-card-actions">{actions}</div>}
    </header>
  );
}

/** A tile in the neutral colors, for what is not a block: a note, a group, several blocks. */
export function NeutralSwatch({
  children,
  tone = 'neutral',
}: {
  readonly children: ReactNode;
  readonly tone?: 'neutral' | 'note';
}) {
  return (
    <span className={`block-swatch block-swatch--large block-swatch--${tone}`} aria-hidden="true">
      {children}
    </span>
  );
}
