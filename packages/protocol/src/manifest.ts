import { z } from 'zod';
import { findParameterReferences, findUnknownParameterReferences } from './references.js';

/** Manifest format this build reads and writes. */
export const MANIFEST_SCHEMA_VERSION = 1;

/** Answers a console script can hold. */
export const STDIN_SCRIPT_MAX_ENTRIES = 100;
/** How long a console script waits for its text when the entry sets no `timeout`. */
export const STDIN_TIMEOUT_DEFAULT_SECONDS = 30;
const STDIN_TIMEOUT_MAX_SECONDS = 86_400;

/**
 * Ids become folder names, so the pattern also keeps out path separators and the device names
 * Windows reserves, which it treats as devices even with an extension.
 */
export const IDENTIFIER_PATTERN =
  /^(?!(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$))[a-z0-9]+(?:[.-][a-z0-9]+)*$/;
export const IDENTIFIER_MAX_LENGTH = 128;
const SEMVER_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
export const NAME_PATTERN = /^[a-zA-Z][a-zA-Z0-9_-]*$/;
const FLAG_PATTERN = /^(?:--?|\/)[a-zA-Z0-9?][a-zA-Z0-9_-]*$/;
const INTERPRETER_PATTERN = /^[a-zA-Z0-9._+-]+$/;
const ENVIRONMENT_NAME_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

/** What a tool can declare it does. Declarations inform the user; they are not enforced. */
export const PERMISSIONS = [
  'filesystem.read',
  'filesystem.write',
  'network',
  'process.spawn',
  'system.modify',
  'credentials',
  'hardware',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

/** Tells whether a value can name a tool or a Workspace, and so a folder. */
export function isValidIdentifier(value: string): boolean {
  return value.length <= IDENTIFIER_MAX_LENGTH && IDENTIFIER_PATTERN.test(value);
}

const nonEmpty = z.string().min(1);

/** What Browse picks for a path: a file, or a folder. */
export const PATH_PICKS = ['file', 'folder'] as const;

export type PathPick = (typeof PATH_PICKS)[number];

/** Most extensions a path can limit Browse to. */
export const PATH_EXTENSIONS_MAX = 50;

/** An extension without its dot, such as `log`. */
export const PATH_EXTENSION_PATTERN = /^[a-zA-Z0-9]{1,16}$/;

/**
 * What a path value says about what it names: a file or a folder, so Browse opens the right
 * dialog, and for a file the extensions Browse lets the user choose. A file of any kind when left
 * out.
 */
export const pathFields = {
  pick: z.enum(PATH_PICKS).optional(),
  extensions: z
    .array(z.string().regex(PATH_EXTENSION_PATTERN))
    .min(1)
    .max(PATH_EXTENSIONS_MAX)
    .optional(),
};

/** A folder has no extension to limit Browse to. */
export function pathFieldsFit(value: {
  readonly pick?: PathPick | undefined;
  readonly extensions?: readonly string[] | undefined;
}): boolean {
  return value.pick !== 'folder' || value.extensions === undefined;
}

export const PATH_FOLDER_EXTENSIONS = 'A path that names a folder cannot list file extensions';

const commandSchema = z.strictObject({
  program: nonEmpty,
  args: z.array(z.string()).default([]),
});

const parameterFields = {
  name: z.string().regex(NAME_PATTERN),
  label: nonEmpty,
  description: nonEmpty.optional(),
  required: z.boolean().default(false),
  flag: z.string().regex(FLAG_PATTERN).optional(),
  /** Hands the value over in this environment variable rather than as an argument. */
  env: z.string().regex(ENVIRONMENT_NAME_PATTERN).optional(),
  /** Hands the value over only through the console script, never as an argument. */
  stdin: z.boolean().default(false),
  /** `false` keeps the value from later blocks. Offered when left out, unless it is secret. */
  offer: z.boolean().optional(),
};

const parameterSchema = z.discriminatedUnion('type', [
  z.strictObject({
    ...parameterFields,
    type: z.literal('string'),
    secret: z.boolean().default(false),
    default: z.string().optional(),
  }),
  z
    .strictObject({
      ...parameterFields,
      type: z.literal('path'),
      ...pathFields,
      default: z.string().optional(),
    })
    .refine(pathFieldsFit, {
      message: PATH_FOLDER_EXTENSIONS,
      path: ['extensions'],
      params: { problem: 'folder-extensions' },
    }),
  z.strictObject({
    ...parameterFields,
    type: z.literal('integer'),
    default: z.int().optional(),
  }),
  z.strictObject({
    ...parameterFields,
    type: z.literal('number'),
    default: z.number().optional(),
  }),
  z.strictObject({
    ...parameterFields,
    type: z.literal('boolean'),
    // A boolean has no value of its own, so it can only appear as a flag.
    flag: z.string().regex(FLAG_PATTERN),
    env: z.never().optional(),
    stdin: z.literal(false).default(false),
    default: z.boolean().optional(),
  }),
  z.strictObject({
    ...parameterFields,
    type: z.literal('choice'),
    choices: z.array(nonEmpty).min(1),
    default: nonEmpty.optional(),
  }),
]);

const outputFields = {
  name: z.string().regex(NAME_PATTERN),
  description: nonEmpty.optional(),
};

/** Fields a JSON output can declare, and columns, keys or console values for the other formats. */
export const OUTPUT_FIELDS_MAX = 100;

/** Types a field of a JSON output can have. A list holds text, such as file names. */
export const OUTPUT_FIELD_TYPES = [
  'string',
  'path',
  'integer',
  'number',
  'boolean',
  'list',
] as const;

/** Types a CSV column, a `key=value` key or a console value can have: one value each, never a list. */
export const OUTPUT_VALUE_TYPES = ['string', 'path', 'integer', 'number', 'boolean'] as const;

/** Separators a CSV output can name. Left out, Bildora finds it from the file. */
export const CSV_SEPARATORS = [',', ';', '\t', '|'] as const;

const outputFieldSchema = z.strictObject({
  name: z.string().regex(NAME_PATTERN),
  type: z.enum(OUTPUT_FIELD_TYPES),
  description: nonEmpty.optional(),
  /** Kept from history and from other blocks. Only text can be secret. */
  secret: z.boolean().default(false),
});

const valueFields = {
  name: z.string().regex(NAME_PATTERN),
  type: z.enum(OUTPUT_VALUE_TYPES),
  description: nonEmpty.optional(),
};

const csvColumnSchema = z.strictObject({
  ...valueFields,
  /** The column's name in the first row, when it is not a valid name. Only with a header. */
  heading: nonEmpty.optional(),
});

const keyValueKeySchema = z.strictObject({
  ...valueFields,
  /** The key as the file writes it, when it is not a valid name. */
  key: nonEmpty.optional(),
});

const consoleValueSchema = z.strictObject({
  ...valueFields,
  /** Literal text that comes before the value on its line. The last line that has it counts. */
  after: nonEmpty,
});

const outputSchema = z.union([
  z.strictObject({ ...outputFields, param: z.string().regex(NAME_PATTERN) }),
  /** A path the tool writes to. Names a file when `pick` is left out. */
  z.strictObject({ ...outputFields, path: nonEmpty, pick: z.enum(PATH_PICKS).optional() }),
  /**
   * A JSON file the tool writes, holding one object with these fields. Bildora reads it after the
   * tool ends. A relative path is read from the tool's folder, and it may use path variables.
   */
  z.strictObject({
    ...outputFields,
    json: nonEmpty,
    fields: z.array(outputFieldSchema).min(1).max(OUTPUT_FIELDS_MAX),
  }),
  /** A CSV file the tool writes, read after it ends like a JSON output. */
  z.strictObject({
    ...outputFields,
    csv: nonEmpty,
    /** Whether the first row names the columns rather than holding data. */
    header: z.boolean().default(true),
    separator: z.enum(CSV_SEPARATORS).optional(),
    columns: z.array(csvColumnSchema).min(1).max(OUTPUT_FIELDS_MAX),
  }),
  /** A file of `key=value` lines the tool writes, read after it ends like a JSON output. */
  z.strictObject({
    ...outputFields,
    keyValue: nonEmpty,
    keys: z.array(keyValueKeySchema).min(1).max(OUTPUT_FIELDS_MAX),
  }),
  /** Values the tool prints in its console, each after a text, read after it ends. */
  z.strictObject({
    ...outputFields,
    console: z.array(consoleValueSchema).min(1).max(OUTPUT_FIELDS_MAX),
  }),
]);

type Output = z.output<typeof outputSchema>;

/** The kinds of output, named by the key that sets each apart. */
export type ToolOutputKind = 'param' | 'path' | 'json' | 'csv' | 'keyValue' | 'console';

/** Tells which kind an output is. */
export function outputKind(output: Output): ToolOutputKind {
  if ('param' in output) return 'param';
  if ('path' in output) return 'path';
  if ('json' in output) return 'json';
  if ('csv' in output) return 'csv';
  if ('keyValue' in output) return 'keyValue';
  return 'console';
}

/** A value an output gives later blocks besides itself: a JSON field, a column, a key or a value. */
export interface OutputPart {
  readonly name: string;
  /** A CSV column is a list, one text per row. */
  readonly type: (typeof OUTPUT_FIELD_TYPES)[number];
  readonly secret: boolean;
  readonly description?: string;
}

/** The values an output gives later blocks besides itself, in the order it declares them. */
export function outputParts(output: Output): readonly OutputPart[] {
  const part = (
    { name, description }: { readonly name: string; readonly description?: string | undefined },
    type: OutputPart['type'],
    secret = false,
  ): OutputPart => ({ name, type, secret, ...(description === undefined ? {} : { description }) });
  if ('json' in output) return output.fields.map((field) => part(field, field.type, field.secret));
  if ('csv' in output) return output.columns.map((column) => part(column, 'list'));
  if ('keyValue' in output) return output.keys.map((key) => part(key, key.type));
  if ('console' in output) return output.console.map((value) => part(value, value.type));
  return [];
}

/**
 * What an output itself holds: the path it names or the file it read, or for a `param` output the
 * parameter's value. Values read from the console have no file, so the output itself holds nothing.
 */
export function outputOwnType(
  output: Output,
  parameters: readonly { readonly name: string; readonly type: string }[],
): 'path' | 'text' | undefined {
  if ('console' in output) return undefined;
  if (!('param' in output)) return 'path';
  return parameters.find(({ name }) => name === output.param)?.type === 'path' ? 'path' : 'text';
}

/** Whether later blocks can read a parameter's value. A secret never reaches them. */
export function isOfferedParameter(parameter: {
  readonly offer?: boolean | undefined;
  readonly secret?: boolean;
}): boolean {
  return parameter.offer !== false && parameter.secret !== true;
}

/** One answer of a console script: wait for `expect` in the output, then type `send` and Enter. */
const scriptEntrySchema = z.strictObject({
  /** Literal text, never a pattern. Without it, the answer follows the one before at once. */
  expect: nonEmpty.optional(),
  send: z.string(),
  /** Seconds to wait for `expect`. */
  timeout: z.int().positive().max(STDIN_TIMEOUT_MAX_SECONDS).optional(),
});

const commonFields = {
  schemaVersion: z.literal(MANIFEST_SCHEMA_VERSION),
  id: z.string().max(IDENTIFIER_MAX_LENGTH).regex(IDENTIFIER_PATTERN),
  name: nonEmpty,
  version: z.string().regex(SEMVER_PATTERN),
  category: nonEmpty.optional(),
  description: nonEmpty.optional(),
  interpreter: z.string().regex(INTERPRETER_PATTERN).optional(),
  permissions: z.array(z.enum(PERMISSIONS)).default([]),
  leftoverProcesses: z.enum(['end', 'keep']).default('end'),
};

const declaredFields = {
  parameters: z.array(parameterSchema).default([]),
  outputs: z.array(outputSchema).default([]),
};

const manifestShape = z.discriminatedUnion(
  'level',
  [
    z.strictObject({ ...commonFields, level: z.literal(0), run: commandSchema }),
    z.strictObject({
      ...commonFields,
      ...declaredFields,
      level: z.literal(1),
      run: commandSchema,
      stdin: z.array(scriptEntrySchema).min(1).max(STDIN_SCRIPT_MAX_ENTRIES).optional(),
    }),
  ],
  {
    // The only issue the union raises itself is a level it does not know.
    error: () => 'Level must be 0 or 1: this version of Bildora runs no level 2 tools',
  },
);

function findDuplicates(values: readonly string[]): string[] {
  return [...new Set(values.filter((value, index) => values.indexOf(value) !== index))];
}

type DeclaredManifest = Extract<z.output<typeof manifestShape>, { level: 1 }>;

/** Answers may refer only to declared parameters, and every stdin parameter needs an answer. */
function checkScript(manifest: DeclaredManifest, context: z.RefinementCtx): void {
  const script = manifest.stdin ?? [];
  const declared = new Set(manifest.parameters.map(({ name }) => name));
  const answered = new Set<string>();

  script.forEach((entry, index) => {
    const path = ['stdin', index];
    if (entry.timeout !== undefined && entry.expect === undefined) {
      context.addIssue({
        code: 'custom',
        path: [...path, 'timeout'],
        message: 'A time limit needs an expect text to wait for',
        params: { problem: 'timeout-without-expect' },
      });
    }
    for (const reference of findUnknownParameterReferences(entry.send)) {
      context.addIssue({
        code: 'custom',
        path: [...path, 'send'],
        message: `"${reference}" is not a reference an answer can use`,
        params: { problem: 'answer-reference-invalid', reference },
      });
    }
    for (const name of findParameterReferences(entry.send)) {
      answered.add(name);
      if (!declared.has(name)) {
        context.addIssue({
          code: 'custom',
          path: [...path, 'send'],
          message: `Answer refers to unknown parameter "${name}"`,
          params: { problem: 'answer-unknown-parameter', name },
        });
      }
    }
  });

  manifest.parameters.forEach((parameter, index) => {
    if (!parameter.stdin) {
      return;
    }
    if (manifest.stdin === undefined) {
      context.addIssue({
        code: 'custom',
        path: ['parameters', index, 'stdin'],
        message: `Parameter "${parameter.name}" is marked stdin, but the manifest has no stdin script`,
        params: { problem: 'stdin-without-script', name: parameter.name },
      });
    } else if (!answered.has(parameter.name)) {
      context.addIssue({
        code: 'custom',
        path: ['parameters', index, 'stdin'],
        message: `Parameter "${parameter.name}" is marked stdin, but no answer refers to it`,
        params: { problem: 'stdin-without-answer', name: parameter.name },
      });
    }
  });
}

/** The key that names the file or folder an output reads, if it reads one. */
function outputFileKey(output: Output): 'path' | 'json' | 'csv' | 'keyValue' | undefined {
  const kind = outputKind(output);
  return kind === 'param' || kind === 'console' ? undefined : kind;
}

/**
 * A result's file may hold `{{params.<name>}}`, read from what the run recorded: the parameter must
 * exist, and must not be secret, since a run records no value for a secret.
 */
function checkOutputFile(
  output: Output,
  parameters: DeclaredManifest['parameters'],
  path: readonly (string | number)[],
  context: z.RefinementCtx,
): void {
  const key = outputFileKey(output);
  if (key === undefined) return;
  const file = (output as Record<string, unknown>)[key];
  if (typeof file !== 'string') return;
  for (const name of new Set(findParameterReferences(file))) {
    const parameter = parameters.find((item) => item.name === name);
    if (parameter === undefined) {
      context.addIssue({
        code: 'custom',
        path: [...path, key],
        message: `Output "${output.name}" names its file with unknown parameter "${name}"`,
        params: { problem: 'path-unknown-parameter', name },
      });
    } else if (parameter.type === 'string' && parameter.secret) {
      context.addIssue({
        code: 'custom',
        path: [...path, key],
        message: `Output "${output.name}" cannot name its file with secret parameter "${name}", whose value no run keeps`,
        params: { problem: 'path-secret-parameter', name },
      });
    }
  }
}

/** Adds the rules a JSON Schema cannot state, which the published schema therefore leaves out. */
export const toolManifestSchema = manifestShape.superRefine((manifest, context) => {
  if (manifest.level === 0) {
    return;
  }
  const { parameters, outputs } = manifest;

  for (const name of findDuplicates(parameters.map((parameter) => parameter.name))) {
    context.addIssue({
      code: 'custom',
      path: ['parameters'],
      message: `Parameter "${name}" is declared more than once`,
      params: { problem: 'parameter-duplicate', name },
    });
  }
  for (const name of findDuplicates(outputs.map((output) => output.name))) {
    context.addIssue({
      code: 'custom',
      path: ['outputs'],
      message: `Output "${name}" is declared more than once`,
      params: { problem: 'output-duplicate', name },
    });
  }

  const environmentNames = parameters.flatMap(({ env }) => (env === undefined ? [] : [env]));
  // Windows reads environment names without regard to case.
  for (const name of findDuplicates(environmentNames.map((env) => env.toUpperCase()))) {
    context.addIssue({
      code: 'custom',
      path: ['parameters'],
      message: `Environment variable "${name}" is used more than once`,
      params: { problem: 'env-duplicate', name },
    });
  }

  checkScript(manifest, context);

  let sawOptionalPositional = false;
  parameters.forEach((parameter, index) => {
    const path = ['parameters', index];
    if (parameter.stdin && (parameter.flag !== undefined || parameter.env !== undefined)) {
      context.addIssue({
        code: 'custom',
        path: [...path, 'stdin'],
        message: 'A parameter marked stdin reaches the tool only through the script',
        params: { problem: 'stdin-with-flag' },
      });
    }
    if (parameter.env !== undefined && parameter.flag !== undefined) {
      context.addIssue({
        code: 'custom',
        path: [...path, 'env'],
        message: 'A parameter reaches the tool as a flag or as a variable, not both',
        params: { problem: 'flag-and-env' },
      });
    }
    if (parameter.type === 'string' && parameter.secret && parameter.default !== undefined) {
      context.addIssue({
        code: 'custom',
        path: [...path, 'default'],
        message: 'A secret parameter cannot have a default, because manifests are shared',
        params: { problem: 'secret-default' },
      });
    }
    if (parameter.type === 'string' && parameter.secret && parameter.offer === true) {
      context.addIssue({
        code: 'custom',
        path: [...path, 'offer'],
        message: 'A secret parameter is never offered to later blocks',
        params: { problem: 'secret-offered' },
      });
    }
    if (
      parameter.type === 'choice' &&
      parameter.default !== undefined &&
      !parameter.choices.includes(parameter.default)
    ) {
      context.addIssue({
        code: 'custom',
        path: [...path, 'default'],
        message: `Default "${parameter.default}" is not one of the choices`,
        params: { problem: 'default-not-a-choice', value: parameter.default },
      });
    }
    if (parameter.flag === undefined && parameter.env === undefined && !parameter.stdin) {
      if (parameter.required && sawOptionalPositional) {
        context.addIssue({
          code: 'custom',
          path,
          message: 'A required positional parameter cannot follow an optional one',
          params: { problem: 'positional-order' },
        });
      }
      sawOptionalPositional ||= !parameter.required;
    }
  });

  outputs.forEach((output, index) => {
    const path = ['outputs', index];
    checkOutputFile(output, parameters, path, context);
    const reported = new Set<string>();
    const reportDuplicates = (key: string, names: readonly string[], what: string): void => {
      for (const name of findDuplicates(names)) {
        if (reported.has(`${what} ${name}`)) continue;
        reported.add(`${what} ${name}`);
        context.addIssue({
          code: 'custom',
          path: [...path, key],
          message: `${what} "${name}" is declared more than once`,
          params: { problem: 'part-duplicate', part: what.toLowerCase(), name },
        });
      }
    };

    if ('json' in output) {
      reportDuplicates(
        'fields',
        output.fields.map(({ name }) => name),
        'Field',
      );
      output.fields.forEach((field, position) => {
        if (field.secret && field.type !== 'string') {
          context.addIssue({
            code: 'custom',
            path: [...path, 'fields', position, 'secret'],
            message: `Field "${field.name}" cannot be secret: only text fields can`,
            params: { problem: 'part-secret-type', name: field.name },
          });
        }
      });
      return;
    }
    if ('csv' in output) {
      const { columns } = output;
      reportDuplicates(
        'columns',
        columns.map(({ name }) => name),
        'Column',
      );
      reportDuplicates(
        'columns',
        columns.flatMap(({ heading }) => heading ?? []),
        'Heading',
      );
      columns.forEach((column, position) => {
        if (!output.header && column.heading !== undefined) {
          context.addIssue({
            code: 'custom',
            path: [...path, 'columns', position, 'heading'],
            message: `Column "${column.name}" has a heading, but the first row holds data`,
            params: { problem: 'heading-without-header', name: column.name },
          });
        }
      });
      return;
    }
    if ('keyValue' in output) {
      // A key the file writes as it is shares its name, so both must be unique together.
      const written = output.keys.map(({ name, key }) => key ?? name);
      reportDuplicates(
        'keys',
        output.keys.map(({ name }) => name),
        'Key',
      );
      reportDuplicates('keys', written, 'Key');
      return;
    }
    if ('console' in output) {
      reportDuplicates(
        'console',
        output.console.map(({ name }) => name),
        'Value',
      );
      return;
    }
    if (!('param' in output)) {
      return;
    }
    const parameter = parameters.find(({ name }) => name === output.param);
    if (parameter === undefined) {
      context.addIssue({
        code: 'custom',
        path: [...path, 'param'],
        message: `Output refers to unknown parameter "${output.param}"`,
        params: { problem: 'param-output-unknown', name: output.param },
      });
    } else if (parameter.type === 'string' && parameter.secret) {
      context.addIssue({
        code: 'custom',
        path: [...path, 'param'],
        message: `Output cannot come from secret parameter "${output.param}"`,
        params: { problem: 'param-output-secret', name: output.param },
      });
    } else if (parameter.offer === false) {
      context.addIssue({
        code: 'custom',
        path: [...path, 'param'],
        message: `Output cannot come from parameter "${output.param}", which is not offered to later blocks`,
        params: { problem: 'param-output-not-offered', name: output.param },
      });
    }
  });
});

export type ToolManifest = z.output<typeof toolManifestSchema>;
export type ToolManifestInput = z.input<typeof toolManifestSchema>;
export type ToolParameter = z.output<typeof parameterSchema>;
export type ToolOutput = z.output<typeof outputSchema>;
export type ToolParamOutput = Extract<ToolOutput, { param: string }>;
export type ToolPathOutput = Extract<ToolOutput, { path: string }>;
export type ToolJsonOutput = Extract<ToolOutput, { json: string }>;
export type ToolCsvOutput = Extract<ToolOutput, { csv: string }>;
export type ToolKeyValueOutput = Extract<ToolOutput, { keyValue: string }>;
export type ToolConsoleOutput = Extract<ToolOutput, { console: unknown }>;
export type ToolOutputField = z.output<typeof outputFieldSchema>;
export type ToolOutputFieldType = (typeof OUTPUT_FIELD_TYPES)[number];
export type ToolOutputValueType = (typeof OUTPUT_VALUE_TYPES)[number];
export type ToolCsvColumn = z.output<typeof csvColumnSchema>;
export type ToolKeyValueKey = z.output<typeof keyValueKeySchema>;
export type ToolConsoleValue = z.output<typeof consoleValueSchema>;
export type CsvSeparator = (typeof CSV_SEPARATORS)[number];
export type ToolCommand = z.output<typeof commandSchema>;
export type ToolScriptEntry = z.output<typeof scriptEntrySchema>;

/** Builds the JSON Schema published for tool authors, from the same source core validates with. */
export function buildToolManifestJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(toolManifestSchema, { target: 'draft-2020-12', io: 'input' });
}
