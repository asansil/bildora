import { PERMISSIONS } from '@bildora/protocol';
import type { Permission, ToolManifest } from '@bildora/protocol';

/** What the form editor holds before it writes a `tool.yaml`: the file of a tool with a form. */
export type FormDraft = Extract<ToolManifest, { level: 1 }>;

/** Texts the file may leave out, which an empty field removes. */
export type OptionalText = 'category' | 'description' | 'interpreter';

/**
 * A draft that starts from what the tool's file already says. A tool without a form keeps its
 * name, program and the interpreter found when it was added, and starts with no parameters.
 */
export function draftFromManifest(manifest: ToolManifest): FormDraft {
  return manifest.level === 1 ? manifest : { ...manifest, level: 1, parameters: [], outputs: [] };
}

/** Sets a text the file may leave out, leaving it out when the field is empty. */
export function withText(draft: FormDraft, key: OptionalText, value: string): FormDraft {
  if (value !== '') return { ...draft, [key]: value };
  return Object.fromEntries(Object.entries(draft).filter(([name]) => name !== key)) as FormDraft;
}

/** Whether the person changed anything since the editor opened, whatever order the keys took. */
export function draftDiffers(draft: FormDraft, initial: FormDraft): boolean {
  return canonical(draft) !== canonical(initial);
}

function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    item === null || typeof item !== 'object' || Array.isArray(item)
      ? item
      : Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))),
  );
}

/** Where the file goes: next to the program, in the folder that holds it. */
export function manifestPath(program: string): string {
  const cut = Math.max(program.lastIndexOf('\\'), program.lastIndexOf('/'));
  const separator = cut === -1 ? '\\' : (program[cut] ?? '\\');
  return cut === -1 ? 'tool.yaml' : `${program.slice(0, cut)}${separator}tool.yaml`;
}

/** The keys a result names its file or folder with, which may hold `{{params.<name>}}`. */
const RESULT_PATH_KEYS = ['path', 'json', 'csv', 'keyValue'] as const;

/**
 * Follows a parameter's new name everywhere the draft refers to it: in console answers, in result
 * paths and in results that hand on its value.
 */
export function withParameterRenamed(draft: FormDraft, from: string, to: string): FormDraft {
  const reference = `{{params.${from}}}`;
  const renamed = (text: string): string => text.split(reference).join(`{{params.${to}}}`);
  const outputs = draft.outputs.map((output) => {
    const next: Record<string, unknown> = { ...output };
    if ('param' in output && output.param === from) next['param'] = to;
    for (const key of RESULT_PATH_KEYS) {
      const value = next[key];
      if (typeof value === 'string') next[key] = renamed(value);
    }
    return next as (typeof draft.outputs)[number];
  });
  const stdin = draft.stdin?.map((answer) => ({ ...answer, send: renamed(answer.send) }));
  return { ...draft, outputs, ...(stdin === undefined ? {} : { stdin }) };
}

/**
 * Declares a permission or takes it back. The list keeps the fixed list's order, so the file reads
 * the same whatever order they were ticked in.
 */
export function withPermission(
  permissions: readonly Permission[],
  permission: Permission,
  declared: boolean,
): Permission[] {
  return PERMISSIONS.filter((item) =>
    item === permission ? declared : permissions.includes(item),
  );
}
