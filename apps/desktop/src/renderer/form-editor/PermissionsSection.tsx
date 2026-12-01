import { useId } from 'react';
import { PERMISSIONS } from '@bildora/protocol';
import type { Permission } from '@bildora/protocol';
import { t } from '../../shared/i18n/translate.js';
import type { MessageKey } from '../../shared/i18n/translate.js';
import { withPermission } from './form-draft.js';

const TEXTS: Record<Permission, readonly [MessageKey, MessageKey]> = {
  'filesystem.read': ['permission.filesystemRead', 'permission.filesystemReadHint'],
  'filesystem.write': ['permission.filesystemWrite', 'permission.filesystemWriteHint'],
  network: ['permission.network', 'permission.networkHint'],
  'process.spawn': ['permission.processSpawn', 'permission.processSpawnHint'],
  'system.modify': ['permission.systemModify', 'permission.systemModifyHint'],
  credentials: ['permission.credentials', 'permission.credentialsHint'],
  hardware: ['permission.hardware', 'permission.hardwareHint'],
};

interface PermissionsSectionProps {
  readonly permissions: readonly Permission[];
  readonly onChange: (permissions: Permission[]) => void;
}

/** What the program says it does, from the fixed list every tool declares from. */
export function PermissionsSection({ permissions, onChange }: PermissionsSectionProps) {
  const id = useId();
  return (
    <section className="form-editor-section" aria-labelledby={`${id}-heading`}>
      <h2 id={`${id}-heading`}>{t('formEditor.permissions')}</h2>
      <p className="field-hint">{t('formEditor.permissionsHint')}</p>
      <div className="permission-list" role="group" aria-labelledby={`${id}-heading`}>
        {PERMISSIONS.map((permission) => {
          const [label, hint] = TEXTS[permission];
          const key = `${id}-${permission}`;
          return (
            <label key={permission} className="permission">
              <input
                type="checkbox"
                aria-labelledby={`${key}-label`}
                aria-describedby={`${key}-hint`}
                checked={permissions.includes(permission)}
                onChange={(event) => {
                  onChange(withPermission(permissions, permission, event.target.checked));
                }}
              />
              <strong id={`${key}-label`}>{t(label)}</strong>
              <span className="field-hint" id={`${key}-hint`}>
                {t(hint)}
              </span>
            </label>
          );
        })}
      </div>
    </section>
  );
}
