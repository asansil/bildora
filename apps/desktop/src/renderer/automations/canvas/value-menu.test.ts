import { describe, expect, it } from 'vitest';
import { isHeading } from '../../shell/menu-model.js';
import type { MenuEntry } from '../../shell/menu-model.js';
import type { ParameterView } from '../../../shared/ipc-contract.js';
import { blockMenuItems } from './value-menu.js';
import { choiceFits } from './values.js';
import type { ValueChoice } from './values.js';

const nothing = (): void => undefined;

/** A menu as text: `# ` before a title, `—` for a separator, `>` for a nested item, `(x)` dimmed. */
function shown(entries: readonly MenuEntry[]): string[] {
  return entries.map((entry) => {
    if (entry === 'separator') return '—';
    if (isHeading(entry)) return `# ${entry.heading}`;
    const nested = entry.nested === true ? '> ' : '';
    const dimmed = entry.disabled === true ? ' (x)' : '';
    return `${nested}${entry.label} [${entry.detail ?? ''}]${dimmed}`;
  });
}

const scan: ValueChoice[] = [
  {
    group: 'setting',
    block: 'scan',
    label: 'Log file',
    expression: 'scan.log',
    type: 'path',
    pick: 'file',
    fits: false,
  },
  {
    group: 'result',
    block: 'scan',
    label: 'result',
    expression: 'steps.scan.outputs.result',
    type: 'text',
    fits: false,
  },
  {
    group: 'result',
    block: 'scan',
    label: 'result › errors',
    expression: 'steps.scan.outputs.result.errors',
    type: 'integer',
    field: 'errors',
    fits: true,
  },
  {
    group: 'loop',
    block: 'each',
    label: 'Item',
    expression: 'loop.item',
    type: 'path',
    fits: true,
  },
];

describe('the menu a pick-whip opens on a block', () => {
  it('sets apart settings and results under titles, each with its kind', () => {
    expect(shown(blockMenuItems(scan, 'scan', nothing))).toEqual([
      '# Settings',
      'Log file [file] (x)',
      '—',
      '# Results',
      'result [text] (x)',
      '> errors [whole number]',
    ]);
  });

  it('shows the values of the round on a loop', () => {
    expect(shown(blockMenuItems(scan, 'each', nothing))).toEqual(['# This round', 'Item [path]']);
  });

  it('says when a block has nothing to offer', () => {
    expect(shown(blockMenuItems(scan, 'other', nothing))).toEqual([
      'Nothing in this block fits here [] (x)',
    ]);
  });
});

describe('whether a path fits a path parameter', () => {
  const folderParameter: ParameterView = {
    name: 'out',
    label: 'Out',
    type: 'path',
    pick: 'folder',
    required: false,
    delivery: 'argument',
  };
  // Without `pick`, a path parameter takes a file.
  const fileParameter: ParameterView = {
    name: 'in',
    label: 'In',
    type: 'path',
    required: false,
    delivery: 'argument',
  };
  const path = (pick?: 'file' | 'folder'): ValueChoice => ({
    group: 'setting',
    label: 'Where',
    expression: 'a.where',
    type: 'path',
    ...(pick === undefined ? {} : { pick }),
    fits: true,
  });

  it('keeps files and folders apart', () => {
    expect(choiceFits(path('file'), folderParameter)).toBe(false);
    expect(choiceFits(path('folder'), folderParameter)).toBe(true);
    expect(choiceFits(path('folder'), fileParameter)).toBe(false);
    expect(choiceFits(path('file'), fileParameter)).toBe(true);
  });

  it('lets a path that does not say which fit either', () => {
    expect(choiceFits(path(), folderParameter)).toBe(true);
    expect(choiceFits(path(), fileParameter)).toBe(true);
  });
});
