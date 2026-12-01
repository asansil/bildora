import { isOfferedParameter, outputKind, outputParts } from '@bildora/protocol';
import type { ToolOutput, ToolParameter } from '@bildora/protocol';
import { t } from '../../shared/i18n/translate.js';
import type { MessageKey } from '../../shared/i18n/translate.js';
import { shownType } from './parameter-draft.js';
import type { ShownType } from './parameter-draft.js';

/** The name the editor gives a type. File and Folder are both paths in the file. */
export function shownTypeText(type: ShownType): string {
  const keys: Record<ShownType, MessageKey> = {
    string: 'formEditor.typeText',
    file: 'formEditor.typeFile',
    folder: 'formEditor.typeFolder',
    integer: 'formEditor.typeInteger',
    number: 'formEditor.typeNumber',
    boolean: 'formEditor.typeBoolean',
    choice: 'formEditor.typeChoice',
  };
  return t(keys[type]);
}

/** The type a parameter row shows. File and Folder are both paths in the file, told apart by `pick`. */
export function typeText(parameter: ToolParameter): string {
  return shownTypeText(shownType(parameter));
}

/** How the value reaches the program, in the few words a row has room for. */
export function reachesText(parameter: ToolParameter): string {
  if (parameter.stdin) return t('formEditor.reachesConsole');
  if (parameter.env !== undefined) return t('formEditor.reachesEnv', { name: parameter.env });
  return parameter.flag ?? t('formEditor.reachesPosition');
}

/** What a parameter gives later blocks, as the From the form list of Results shows it. */
export function offeredText(parameter: ToolParameter): string | undefined {
  return isOfferedParameter(parameter)
    ? undefined
    : t(
        parameter.type === 'string' && parameter.secret
          ? 'formEditor.secretNeverShared'
          : 'formEditor.notOffered',
      );
}

/** The tag of a result row: File, Folder, or Data with its format. */
export function resultKindText(output: ToolOutput): string {
  switch (outputKind(output)) {
    case 'param':
      return t('formEditor.kindSetting');
    case 'path':
      return t(
        'pick' in output && output.pick === 'folder'
          ? 'formEditor.kindFolder'
          : 'formEditor.kindFile',
      );
    case 'json':
      return t('formEditor.kindData', { format: 'JSON' });
    case 'csv':
      return t('formEditor.kindData', { format: 'CSV' });
    case 'keyValue':
      return t('formEditor.kindData', { format: t('formEditor.formatKeyValue') });
    case 'console':
      return t('formEditor.kindData', { format: t('formEditor.formatConsole') });
  }
}

/** Where a result comes from, with how many values it holds when it is data. */
export function resultWhereText(output: ToolOutput): string {
  const where =
    'param' in output
      ? t('formEditor.fromSetting', { name: output.param })
      : 'path' in output
        ? output.path
        : 'json' in output
          ? output.json
          : 'csv' in output
            ? output.csv
            : 'keyValue' in output
              ? output.keyValue
              : t('formEditor.printedInConsole');
  const parts = outputParts(output).length;
  return parts === 0 ? where : t('formEditor.valuesFrom', { count: parts, where });
}
