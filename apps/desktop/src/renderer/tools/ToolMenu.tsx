import { useRef, useState } from 'react';
import { Ellipsis } from 'lucide-react';
import { t } from '../../shared/i18n/translate.js';
import type { ToolView } from '../../shared/ipc-contract.js';
import { ContextMenu } from '../shell/ContextMenu.js';
import type { MenuEntry } from '../shell/menu-model.js';

export type ToolMenuAction = 'open' | 'form' | 'edit' | 'move' | 'remove';

/**
 * What can be done to a tool besides running it: its details, its scope and, apart and last,
 * Remove. Moving and removing wait until the tool stops. The row's menu and the ⋯ button of the
 * tool's view list the same items from here, so they never drift apart.
 */
export function toolManageItems(tool: ToolView, running: boolean): MenuEntry<ToolMenuAction>[] {
  const busy = running ? { disabled: true } : {};
  return [
    { label: t('tool.edit'), action: 'edit' },
    {
      label: t(tool.scope === 'global' ? 'tool.moveToWorkspace' : 'tool.moveToGlobal'),
      action: 'move',
      ...busy,
    },
    'separator',
    { label: t('tool.remove'), action: 'remove', danger: true, ...busy },
  ];
}

interface ToolMenuProps {
  readonly tool: ToolView;
  readonly x: number;
  readonly y: number;
  readonly running: boolean;
  readonly onAction: (action: ToolMenuAction) => void;
  readonly onClose: () => void;
}

/** A tool row's menu: Open, Create form… or Edit form…, then what the tool's ⋯ button offers. */
export function ToolMenu({ tool, x, y, running, onAction, onClose }: ToolMenuProps) {
  return (
    <ContextMenu<ToolMenuAction>
      x={x}
      y={y}
      label={t('tool.menu', { name: tool.name })}
      items={[
        { label: t('tool.open'), action: 'open' },
        { label: t(tool.level === 0 ? 'tool.createForm' : 'tool.editForm'), action: 'form' },
        'separator',
        ...toolManageItems(tool, running),
      ]}
      onAction={onAction}
      onClose={onClose}
    />
  );
}

interface ToolMoreButtonProps {
  readonly tool: ToolView;
  readonly running: boolean;
  readonly onEdit: () => void;
  readonly onMove: () => void;
  readonly onRemove: () => void;
}

/** The ⋯ button in a tool's header, as a block's card has one, with the rarer actions. */
export function ToolMoreButton({ tool, running, onEdit, onMove, onRemove }: ToolMoreButtonProps) {
  const button = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ x: number; y: number }>();
  const label = t('tool.menu', { name: tool.name });
  return (
    <>
      <button
        ref={button}
        type="button"
        className="icon-button tool-more"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={at !== undefined}
        title={t('canvas.moreActions')}
        onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          setAt({ x: box.left, y: box.bottom });
        }}
      >
        <Ellipsis className="icon" aria-hidden="true" />
      </button>
      {at === undefined ? null : (
        <ContextMenu<ToolMenuAction>
          x={at.x}
          y={at.y}
          label={label}
          items={toolManageItems(tool, running)}
          onAction={(action) => {
            setAt(undefined);
            if (action === 'edit') onEdit();
            else if (action === 'move') onMove();
            else if (action === 'remove') onRemove();
          }}
          onClose={() => {
            setAt(undefined);
            button.current?.focus();
          }}
        />
      )}
    </>
  );
}
