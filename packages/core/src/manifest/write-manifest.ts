import { win32 } from 'node:path';
import { stringify } from 'yaml';

type Mapping = Record<string, unknown>;

/** The order a person reads a file in: who the tool is, how it runs, then what it declares. */
const TOP_KEYS = [
  'schemaVersion',
  'id',
  'name',
  'version',
  'level',
  'category',
  'description',
  'interpreter',
  'permissions',
  'leftoverProcesses',
  'run',
  'parameters',
  'outputs',
  'stdin',
];
const RUN_KEYS = ['program', 'args'];
const PARAMETER_KEYS = [
  'name',
  'type',
  'label',
  'description',
  'required',
  'choices',
  'pick',
  'extensions',
  'secret',
  'default',
  'flag',
  'env',
  'stdin',
  'offer',
];
const OUTPUT_KEYS = [
  'name',
  'description',
  'param',
  'path',
  'json',
  'csv',
  'keyValue',
  'console',
  'pick',
  'extensions',
  'header',
  'separator',
  'fields',
  'columns',
  'keys',
];
const ITEM_KEYS = ['name', 'type', 'heading', 'key', 'after', 'description', 'secret'];
const ANSWER_KEYS = ['expect', 'send', 'timeout'];

/** Values the schema fills in when a key is left out, which the file therefore leaves out. */
const TOP_DEFAULTS: Mapping = {
  permissions: [],
  leftoverProcesses: 'end',
  parameters: [],
  outputs: [],
};
const RUN_DEFAULTS: Mapping = { args: [] };
const PARAMETER_DEFAULTS: Mapping = { required: false, stdin: false, secret: false };
const OUTPUT_DEFAULTS: Mapping = { header: true };
const ITEM_DEFAULTS: Mapping = { secret: false };

function isMapping(value: unknown): value is Mapping {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isDefault(value: unknown, fallback: unknown): boolean {
  if (Array.isArray(value) && Array.isArray(fallback)) {
    return value.length === 0 && fallback.length === 0;
  }
  return value === fallback;
}

/** The mapping's keys in `order`, any others after them, without those that hold their default. */
function tidy(value: unknown, order: readonly string[], defaults: Mapping): unknown {
  if (!isMapping(value)) return value;
  const keys = [
    ...order.filter((key) => Object.hasOwn(value, key)),
    ...Object.keys(value).filter((key) => !order.includes(key)),
  ];
  return Object.fromEntries(
    keys
      .filter(
        (key) =>
          value[key] !== undefined &&
          !(Object.hasOwn(defaults, key) && isDefault(value[key], defaults[key])),
      )
      .map((key) => [key, value[key]]),
  );
}

function tidyList(value: unknown, tidyItem: (item: unknown) => unknown): unknown {
  return Array.isArray(value) ? value.map(tidyItem) : value;
}

function tidyOutput(output: unknown): unknown {
  const tidied = tidy(output, OUTPUT_KEYS, OUTPUT_DEFAULTS);
  if (!isMapping(tidied)) return tidied;
  const items = (item: unknown) => tidy(item, ITEM_KEYS, ITEM_DEFAULTS);
  const next: Mapping = { ...tidied };
  for (const key of ['fields', 'columns', 'keys', 'console']) {
    if (Array.isArray(next[key])) next[key] = tidyList(next[key], items);
  }
  return next;
}

/**
 * Writes a tool's file as a person would: keys in a fixed order, and values the schema fills in
 * when they are left out, such as `required: false`, left out. Reading the text back gives the
 * same manifest.
 */
export function manifestText(manifest: Readonly<Mapping>): string {
  return stringify(tidyManifest(manifest), { lineWidth: 0 });
}

/** The manifest as `manifestText` writes it, as data: keys in order and defaults left out. */
export function tidyManifest(manifest: Readonly<Mapping>): Mapping {
  const top = tidy(manifest, TOP_KEYS, TOP_DEFAULTS) as Mapping;
  const next: Mapping = { ...top };
  if (Object.hasOwn(next, 'run')) {
    next['run'] = tidy(next['run'], RUN_KEYS, RUN_DEFAULTS);
  }
  if (Object.hasOwn(next, 'parameters')) {
    next['parameters'] = tidyList(next['parameters'], (parameter) =>
      tidy(parameter, PARAMETER_KEYS, PARAMETER_DEFAULTS),
    );
  }
  if (Object.hasOwn(next, 'outputs')) next['outputs'] = tidyList(next['outputs'], tidyOutput);
  if (Object.hasOwn(next, 'stdin')) {
    next['stdin'] = tidyList(next['stdin'], (answer) => tidy(answer, ANSWER_KEYS, {}));
  }
  return next;
}

/**
 * The manifest as the file beside the program holds it: the program named by its file name alone,
 * which Bildora reads from the file's own folder.
 */
export function manifestBesideProgram<Manifest extends Readonly<Mapping>>(
  manifest: Manifest,
): Manifest {
  const run = manifest['run'];
  if (!isMapping(run) || typeof run['program'] !== 'string') return manifest;
  return { ...manifest, run: { ...run, program: win32.basename(run['program']) } };
}
