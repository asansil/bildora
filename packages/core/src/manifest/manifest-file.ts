import { readFile, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { ToolManifest } from '@bildora/protocol';
import { isMap, isNode, isScalar, isSeq, parseDocument } from 'yaml';
import type { Document, YAMLMap, YAMLSeq } from 'yaml';
import { expandPath } from '../runner/expand-paths.js';
import type { PathVariables } from '../runner/expand-paths.js';
import { isMissingFile, writeFileAtomic } from '../storage/data-directory.js';
import { DefinitionError } from '../storage/definition-error.js';
import { parseManifest } from './parse-manifest.js';
import { manifestText, tidyManifest } from './write-manifest.js';

type Mapping = Record<string, unknown>;

const MANIFEST_FILE_NAME = 'tool.yaml';
/** Larger than any real manifest, so that a stray file named like one is not read in full. */
const MANIFEST_BYTE_LIMIT = 1024 * 1024;

function isMapping(value: unknown): value is Mapping {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function plain(node: unknown): unknown {
  return isNode(node) ? node.toJSON() : node;
}

function keyOf(key: unknown): string {
  return String(plain(key));
}

/** A new node for a value, carrying the comments of the node it replaces. */
function replacement(document: Document, node: unknown, value: unknown): unknown {
  const created = document.createNode(value);
  if (isNode(node)) {
    if (node.commentBefore != null) created.commentBefore = node.commentBefore;
    if (node.comment != null) created.comment = node.comment;
  }
  return created;
}

/** The node for `value`, reusing `node` and its comments when it has the same shape. */
function merged(document: Document, node: unknown, value: unknown, full: unknown): unknown {
  if (isMapping(value) && isMap(node)) {
    mergeMap(document, node, value, isMapping(full) ? full : value);
    return node;
  }
  if (Array.isArray(value) && isSeq(node)) {
    mergeSeq(document, node, value, Array.isArray(full) ? full : value);
    return node;
  }
  if (isScalar(node) && !isMapping(value) && !Array.isArray(value)) {
    if (node.value !== value) {
      // A quoted text turned into a number must lose its quotes, or it reads back as text.
      if (typeof node.value !== typeof value) delete node.type;
      node.value = value;
    }
    return node;
  }
  return replacement(document, node, value);
}

/**
 * Keys keep the order the file had, and new ones go after the key they follow in `value`. A key
 * the tidy text leaves out stays when it holds what the manifest holds, such as a written default.
 */
function mergeMap(document: Document, map: YAMLMap, value: Mapping, full: Mapping): void {
  map.items = map.items.filter((pair) => {
    const key = keyOf(pair.key);
    return (
      Object.hasOwn(value, key) ||
      (Object.hasOwn(full, key) && isDeepStrictEqual(plain(pair.value), full[key]))
    );
  });
  let previous = -1;
  for (const key of Object.keys(value)) {
    const index = map.items.findIndex((pair) => keyOf(pair.key) === key);
    if (index === -1) {
      map.items.splice(previous + 1, 0, document.createPair(key, value[key]));
      previous += 1;
    } else {
      const pair = map.items[index];
      if (pair !== undefined) pair.value = merged(document, pair.value, value[key], full[key]);
      previous = index;
    }
  }
}

function nameOf(node: unknown): unknown {
  return isMap(node) ? plain(node.get('name', true)) : undefined;
}

/**
 * Items follow the order of `value`. Each reuses the file's item with the same name, or the same
 * text, so that a moved parameter keeps its comments; one renamed keeps them from its position.
 */
function mergeSeq(
  document: Document,
  seq: YAMLSeq,
  value: readonly unknown[],
  full: unknown[],
): void {
  const old = [...seq.items];
  // The parser keeps a comment above the first item on the list, which must travel with that item.
  const [first] = old;
  if (seq.commentBefore != null && isNode(first) && first.commentBefore == null) {
    first.commentBefore = seq.commentBefore;
    delete seq.commentBefore;
  }
  const used = new Set<number>();
  const names = new Set(value.map((item) => (isMapping(item) ? item['name'] : undefined)));
  const matchOf = (item: unknown, index: number): number => {
    const same = old.findIndex(
      (node, at) =>
        !used.has(at) &&
        (isMapping(item)
          ? item['name'] !== undefined && nameOf(node) === item['name']
          : isScalar(node) && node.value === item),
    );
    if (same !== -1) return same;
    const there = old[index];
    return isMapping(item) && isMap(there) && !used.has(index) && !names.has(nameOf(there))
      ? index
      : -1;
  };
  seq.items = value.map((item, index) => {
    const match = matchOf(item, index);
    if (match === -1) return document.createNode(item);
    used.add(match);
    return merged(document, old[match], item, full[index]);
  });
}

/**
 * Writes a manifest over the text of the file it came from, keeping that file's comments, key
 * order and layout where the values allow it. Text that is not a YAML mapping is written anew.
 */
export function editedManifestText(previous: string, manifest: Readonly<Mapping>): string {
  const document = parseDocument(previous, { uniqueKeys: true });
  if (document.errors.length > 0 || !isMap(document.contents)) return manifestText(manifest);
  mergeMap(document, document.contents, tidyManifest(manifest), { ...manifest });
  return document.toString({ lineWidth: 0 });
}

/**
 * Where the `tool.yaml` of a program goes: its own folder. Undefined when the program is a plain
 * name found through `PATH`, whose folder belongs to the system, or names a path variable this
 * computer has no value for.
 */
export function manifestFileBeside(
  program: string,
  pathVariables: PathVariables,
): string | undefined {
  let expanded: string;
  try {
    expanded = expandPath(program, pathVariables);
  } catch {
    return undefined;
  }
  return isAbsolute(expanded) ? join(dirname(expanded), MANIFEST_FILE_NAME) : undefined;
}

/** The text of a manifest file, or undefined when there is none. */
export async function readManifestFile(path: string): Promise<string | undefined> {
  try {
    const { size } = await stat(path);
    if (size > MANIFEST_BYTE_LIMIT) {
      throw new DefinitionError('This file is too large to be a tool manifest');
    }
    return await readFile(path, 'utf8');
  } catch (error) {
    if (isMissingFile(error)) return undefined;
    throw error;
  }
}

export interface OpenedManifestFile {
  readonly path: string;
  /** The text as it was read, which saving compares with the file to know nobody changed it. */
  readonly text: string;
  readonly manifest: ToolManifest & { level: 1 };
}

/** Why a `tool.yaml` cannot be opened as a tool's form, with what it names instead. */
export type ManifestFileRefusal =
  | { readonly refused: 'missing' }
  | { readonly refused: 'unreadable'; readonly detail: string }
  | { readonly refused: 'level-0' }
  | { readonly refused: 'other-tool'; readonly detail: string }
  | { readonly refused: 'other-program'; readonly detail: string };

function reasonOf(error: unknown): string {
  if (error instanceof DefinitionError) {
    const [first] = error.issues;
    if (first !== undefined) {
      return first.path === '' ? first.message : `${first.path}: ${first.message}`;
    }
  }
  return error instanceof Error ? error.message : String(error);
}

/**
 * Reads the `tool.yaml` at `path` as the form of a tool: a level 1 manifest with the tool's id,
 * naming the same program. Nothing it names is opened or run.
 */
export async function readFormFile(
  path: string,
  expected: { readonly id: string; readonly program: string },
): Promise<OpenedManifestFile | ManifestFileRefusal> {
  let text: string | undefined;
  let manifest: ToolManifest;
  try {
    text = await readManifestFile(path);
    if (text === undefined) return { refused: 'missing' };
    manifest = parseManifest(text);
  } catch (error) {
    return { refused: 'unreadable', detail: reasonOf(error) };
  }
  if (manifest.level !== 1) return { refused: 'level-0' };
  if (manifest.id !== expected.id) return { refused: 'other-tool', detail: manifest.id };
  const program = basename(manifest.run.program);
  if (program.toLowerCase() !== basename(expected.program).toLowerCase()) {
    return { refused: 'other-program', detail: program };
  }
  return { path, text, manifest };
}

/**
 * The form a program already has in the `tool.yaml` beside it, when that file reads as a level 1
 * manifest for the same tool and program. Anything else is not opened, and saving asks first.
 */
export async function openManifestFile(
  path: string,
  expected: { readonly id: string; readonly program: string },
): Promise<OpenedManifestFile | undefined> {
  const read = await readFormFile(path, expected);
  return 'refused' in read ? undefined : read;
}

export type ManifestSave =
  | { readonly saved: true; readonly path: string; readonly text: string }
  /** A file is there that the editor did not open, or that changed since it did. */
  | { readonly saved: false; readonly path: string };

export interface ManifestSaveOptions {
  /** The file as the editor opened it, which is edited keeping its comments. */
  readonly opened?: { readonly path: string; readonly text: string };
  /** Writes over a file the editor did not open. */
  readonly replace?: boolean;
}

/**
 * Saves a manifest as the file at `path`. A new file is written tidy; the file the editor opened
 * is edited keeping its comments; any other file is left alone unless `replace` says otherwise.
 */
export async function saveManifestFile(
  path: string,
  manifest: Readonly<Mapping>,
  options: ManifestSaveOptions = {},
): Promise<ManifestSave> {
  const current = await readManifestFile(path);
  const { opened, replace = false } = options;
  let text: string;
  if (current === undefined || replace) {
    text = manifestText(manifest);
  } else if (opened?.path === path && opened.text === current) {
    text = editedManifestText(current, manifest);
  } else {
    return { saved: false, path };
  }
  // What lands on disk is what Bildora will read, so that is what must be valid.
  const stored = parseManifest(text);
  if (stored.level !== 1) throw new DefinitionError('A form is saved as a level 1 manifest');
  await writeFileAtomic(path, text);
  return { saved: true, path, text };
}
