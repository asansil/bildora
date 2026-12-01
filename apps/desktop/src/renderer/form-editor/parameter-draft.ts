import type { ToolParameter } from '@bildora/protocol';

/** The types the editor offers. File and Folder are both `type: path`, told apart by `pick`. */
export const SHOWN_TYPES = [
  'string',
  'file',
  'folder',
  'integer',
  'number',
  'boolean',
  'choice',
] as const;

export type ShownType = (typeof SHOWN_TYPES)[number];

/** How a value reaches the program: one choice in the editor, one or none of three keys in the file. */
export const REACHES = ['flag', 'position', 'env', 'stdin'] as const;

export type Reach = (typeof REACHES)[number];

/** The keys every parameter can have, whatever its type. */
const COMMON_KEYS = [
  'name',
  'label',
  'description',
  'required',
  'flag',
  'env',
  'stdin',
  'offer',
] as const;

type Fields = Record<string, unknown>;

export function shownType(parameter: ToolParameter): ShownType {
  if (parameter.type !== 'path') return parameter.type;
  return parameter.pick === 'folder' ? 'folder' : 'file';
}

export function reachOf(parameter: ToolParameter): Reach {
  if (parameter.stdin) return 'stdin';
  if (parameter.env !== undefined) return 'env';
  return parameter.flag === undefined ? 'position' : 'flag';
}

/** A copy with `key` set, or left out when `value` is undefined. */
export function withField(parameter: ToolParameter, key: string, value: unknown): ToolParameter {
  const rest = Object.entries(parameter).filter(([name]) => name !== key);
  return Object.fromEntries(value === undefined ? rest : [...rest, [key, value]]) as ToolParameter;
}

/**
 * Changes the type, keeping what still fits: the common keys, and the default when the new type
 * can read it. A Yes / No can only be a flag, so it gets one when it had none.
 */
export function withType(parameter: ToolParameter, type: ShownType): ToolParameter {
  if (type === shownType(parameter)) return parameter;
  const next: Fields = {};
  for (const key of COMMON_KEYS) {
    if (parameter[key] !== undefined) next[key] = parameter[key];
  }
  const text = defaultText(parameter);
  switch (type) {
    case 'string':
      Object.assign(next, { type: 'string', secret: false });
      if (text !== undefined) next['default'] = text;
      break;
    case 'file':
    case 'folder':
      next['type'] = 'path';
      if (type === 'folder') next['pick'] = 'folder';
      else if (parameter.type === 'path' && parameter.extensions !== undefined) {
        next['extensions'] = parameter.extensions;
      }
      if (text !== undefined) next['default'] = text;
      break;
    case 'integer':
    case 'number': {
      next['type'] = type;
      const value = text === undefined ? Number.NaN : Number(text.trim());
      if (
        text?.trim() &&
        Number.isFinite(value) &&
        (type === 'number' || Number.isInteger(value))
      ) {
        next['default'] = value;
      }
      break;
    }
    case 'boolean':
      delete next['env'];
      Object.assign(next, {
        type: 'boolean',
        stdin: false,
        flag: parameter.flag ?? suggestedFlag(parameter.name),
      });
      break;
    case 'choice':
      next['type'] = 'choice';
      next['choices'] = text === undefined ? [] : [text];
      if (text !== undefined) next['default'] = text;
      break;
  }
  return next as ToolParameter;
}

/** The default as text, for a type that reads it back; none for Yes / No. */
function defaultText(parameter: ToolParameter): string | undefined {
  if (parameter.type === 'boolean' || parameter.default === undefined) return undefined;
  return String(parameter.default);
}

/**
 * Changes how the value reaches the program. A flag or a variable starts from the name, and the
 * text the person types then stays, even empty, so the choice does not jump while they type.
 */
export function withReach(parameter: ToolParameter, reach: Reach): ToolParameter {
  if (parameter.type === 'boolean' || reach === reachOf(parameter)) return parameter;
  const next: Fields = { ...parameter, stdin: false };
  delete next['flag'];
  delete next['env'];
  if (reach === 'flag') next['flag'] = parameter.flag ?? suggestedFlag(parameter.name);
  if (reach === 'env') next['env'] = parameter.env ?? suggestedVariable(parameter.name);
  if (reach === 'stdin') next['stdin'] = true;
  return next as ToolParameter;
}

/** `--max-width` for `maxWidth`. */
export function suggestedFlag(name: string): string {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
  return `--${words || 'value'}`;
}

/** `MAX_WIDTH` for `maxWidth`. */
export function suggestedVariable(name: string): string {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase();
  return /^[A-Z_]/.test(words) ? words : `VALUE_${words}`;
}

/** A secret has no default and is never offered, so turning it on drops both. */
export function withSecret(parameter: ToolParameter, secret: boolean): ToolParameter {
  if (parameter.type !== 'string') return parameter;
  const next: Fields = { ...parameter, secret };
  if (secret) {
    delete next['default'];
    delete next['offer'];
  }
  return next as ToolParameter;
}

/** Offered is what the file means when it leaves `offer` out, so only `offer: false` is written. */
export function withOffer(parameter: ToolParameter, offer: boolean): ToolParameter {
  return withField(parameter, 'offer', offer ? undefined : false);
}

/** Splits a typed list on commas, dropping empty entries and spaces round each one. */
export function listFromText(text: string): string[] {
  return text
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item !== '');
}

/** Extensions as Browse wants them: without their dot. */
export function extensionsFromText(text: string): string[] {
  return listFromText(text).map((item) => item.replace(/^\.+/, ''));
}

/** `base`, or `base` with the lowest number from 2 that no other name takes. */
export function uniqueName(base: string, taken: readonly string[]): string {
  if (!taken.includes(base)) return base;
  const stem = base.replace(/\d+$/, '');
  for (let number = 2; ; number++) {
    const name = `${stem}${String(number)}`;
    if (!taken.includes(name)) return name;
  }
}

/** A new Text parameter at the end, given by position, with a name no other parameter has. */
export function newParameter(
  parameters: readonly ToolParameter[],
  label: (number: number) => string,
): ToolParameter {
  const name = uniqueName(
    `parameter${String(parameters.length + 1)}`,
    parameters.map((parameter) => parameter.name),
  );
  return {
    name,
    label: label(Number(/\d+$/.exec(name)?.[0] ?? parameters.length + 1)),
    type: 'string',
    required: false,
    stdin: false,
    secret: false,
  };
}

/** A copy placed right after the parameter, with a name of its own. */
export function duplicated(
  parameters: readonly ToolParameter[],
  index: number,
  label: (original: string) => string,
): ToolParameter[] {
  const parameter = parameters[index];
  if (parameter === undefined) return [...parameters];
  const copy = {
    ...parameter,
    name: uniqueName(
      parameter.name,
      parameters.map((item) => item.name),
    ),
    label: label(parameter.label),
  };
  return [...parameters.slice(0, index + 1), copy, ...parameters.slice(index + 1)];
}

/** Swaps an item with its neighbour; nothing happens at either end. */
export function moved<T>(items: readonly T[], index: number, step: -1 | 1): T[] {
  const target = index + step;
  const item = items[index];
  const other = items[target];
  if (item === undefined || other === undefined) return [...items];
  const next = [...items];
  next[index] = other;
  next[target] = item;
  return next;
}

export function removed<T>(items: readonly T[], index: number): T[] {
  return items.filter((_item, at) => at !== index);
}

export function replaced<T>(items: readonly T[], index: number, item: T): T[] {
  return items.map((current, at) => (at === index ? item : current));
}
