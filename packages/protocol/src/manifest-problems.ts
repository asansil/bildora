import type { z } from 'zod';
import { toolManifestSchema } from './manifest.js';

/**
 * What can be wrong in a manifest, by code, so that the tool editor can word each problem for
 * people who never read the file. The schema's own rules carry their code; the rest are the
 * shape of a value, read from what Zod reports.
 */
export const MANIFEST_PROBLEM_CODES = [
  // The shape of a value.
  'empty',
  'format',
  'not-a-number',
  'not-a-whole-number',
  'too-small',
  'too-big',
  'missing',
  'value',
  'unknown-key',
  'invalid',
  // Rules of the schema.
  'parameter-duplicate',
  'output-duplicate',
  'env-duplicate',
  'answer-reference-invalid',
  'answer-unknown-parameter',
  'timeout-without-expect',
  'stdin-without-script',
  'stdin-without-answer',
  'stdin-with-flag',
  'flag-and-env',
  'secret-default',
  'secret-offered',
  'default-not-a-choice',
  'positional-order',
  'folder-extensions',
  'part-duplicate',
  'part-secret-type',
  'heading-without-header',
  'param-output-unknown',
  'param-output-secret',
  'param-output-not-offered',
  'path-unknown-parameter',
  'path-secret-parameter',
] as const;

export type ManifestProblemCode = (typeof MANIFEST_PROBLEM_CODES)[number];

/** Something wrong in a manifest, where it is and what it names. */
export interface ManifestProblem {
  readonly code: ManifestProblemCode;
  /** Where in the manifest, as keys and list positions, such as `parameters.0.name`. */
  readonly path: readonly (string | number)[];
  /** What the problem names, such as the parameter or the value it is about. */
  readonly params: Readonly<Record<string, string>>;
  /** The problem in English, for logs. The app words it from the code. */
  readonly message: string;
}

function isCode(value: unknown): value is ManifestProblemCode {
  return typeof value === 'string' && (MANIFEST_PROBLEM_CODES as readonly string[]).includes(value);
}

type Issue = z.core.$ZodIssue;

/** The code for an issue the schema's rules did not name: the kind of value that failed. */
function shapeCode(issue: Issue): ManifestProblemCode {
  switch (issue.code) {
    case 'too_small':
      return issue.origin === 'string' && Number(issue.minimum) === 1 ? 'empty' : 'too-small';
    case 'too_big':
      return 'too-big';
    case 'invalid_format':
      return 'format';
    case 'invalid_type':
      if (issue.expected === 'int') return 'not-a-whole-number';
      if (issue.expected === 'number') return 'not-a-number';
      return 'missing';
    case 'invalid_value':
      return 'value';
    case 'unrecognized_keys':
      return 'unknown-key';
    default:
      return 'invalid';
  }
}

/** A union reports what each of its options found: the closest option says what is wrong. */
function flatten(issue: Issue): Issue[] {
  if (issue.code !== 'invalid_union' || issue.errors.length === 0) return [issue];
  const closest = issue.errors.reduce((best, option) => {
    const unknown = (list: readonly Issue[]) =>
      list.filter(({ code }) => code === 'unrecognized_keys').length;
    return unknown(option) < unknown(best) ||
      (unknown(option) === unknown(best) && option.length < best.length)
      ? option
      : best;
  });
  return closest.flatMap((inner) => flatten({ ...inner, path: [...issue.path, ...inner.path] }));
}

/** Turns what Zod found in a manifest into problems. */
export function problemsOfManifestIssues(issues: readonly Issue[]): ManifestProblem[] {
  return issues.flatMap(flatten).map((issue) => {
    const path = issue.path.filter(
      (key): key is string | number => typeof key === 'string' || typeof key === 'number',
    );
    const named: Readonly<Record<string, unknown>> =
      issue.code === 'custom' ? (issue.params ?? {}) : {};
    const ours = named['problem'];
    const params: Record<string, string> = {};
    if (isCode(ours)) {
      for (const [key, value] of Object.entries(named)) {
        if (key === 'problem') continue;
        if (typeof value === 'string' || typeof value === 'number') params[key] = String(value);
      }
    } else if (issue.code === 'unrecognized_keys') {
      params['keys'] = issue.keys.join(', ');
    }
    return {
      code: isCode(ours) ? ours : shapeCode(issue),
      path,
      params,
      message: path.length === 0 ? issue.message : `${path.join('.')}: ${issue.message}`,
    };
  });
}

/** Everything wrong in a manifest, or nothing when it is valid. */
export function manifestProblems(manifest: unknown): ManifestProblem[] {
  const parsed = toolManifestSchema.safeParse(manifest);
  return parsed.success ? [] : problemsOfManifestIssues(parsed.error.issues);
}
