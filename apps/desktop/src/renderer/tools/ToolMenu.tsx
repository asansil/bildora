import { t } from '../../shared/i18n/translate.js';
import type { ToolView } from '../../shared/ipc-contract.js';
import { ContextMenu } from '../shell/ContextMenu.js';

export type ToolMenuAction = 'open' | 'form' | 'edit' | 'move' | 'remove';

interface ToolMenuProps {
  readonly tool: ToolView;
  readonly x: number;
  readonly y: number;
  /** Moving and removing wait until the tool stops, as its view's buttons do. */
  readonly running: boolean;
  readonly onAction: (action: ToolMenuAction) => void;
  readonly onClose: () => void;
}

/** A tool row's menu: Open, Create form… or Edit form…, its details, its scope, Remove last. */
export function ToolMenu({ tool, x, y, running, onAction, onClose }: ToolMenuProps) {
  const busy = running ? { disabled: true } : {};
  return (
    <ContextMenu<ToolMenuAction>
      x={x}
      y={y}
      label={t('tool.menu', { name: tool.name })}
      items={[
        { label: t('tool.open'), action: 'open' },
        { label: t(tool.level === 0 ? 'tool.createForm' : 'tool.editForm'), action: 'form' },
        { label: t('tool.edit'), action: 'edit' },
        {
          label: t(tool.scope === 'global' ? 'tool.moveToWorkspace' : 'tool.moveToGlobal'),
          action: 'move',
          ...busy,
        },
        'separator',
        { label: t('tool.remove'), action: 'remove', danger: true, ...busy },
      ]}
      onAction={onAction}
      onClose={onClose}
    />
  );
}
