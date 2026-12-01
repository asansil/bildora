import type { ToolManifest, ToolParameter } from '@bildora/protocol';
import {
  batchCommandLine,
  isBatchFile,
  programCommandLine,
  renderArguments,
  renderEnvironment,
} from './command-line.js';
import type { ParameterValue } from './command-line.js';
import { scriptInterpreterArguments } from './run-tool.js';

/** What a form holds while it is filled: text for every field but a checkbox. */
export type FormText = Readonly<Record<string, string | boolean>>;

export interface CommandPreview {
  /** The command line a run would start, with the interpreter and program as the file names them. */
  readonly commandLine: string;
  /** The variables that carry parameters, in declared order. */
  readonly environment: readonly (readonly [string, string])[];
}

type DeclaredManifest = Extract<ToolManifest, { level: 1 }>;

/** The value a field holds, or nothing when it is empty or does not fit the parameter. */
function valueOf(
  parameter: ToolParameter,
  text: string | boolean | undefined,
): ParameterValue | undefined {
  if (parameter.type === 'boolean') return text === true;
  if (typeof text !== 'string' || text.trim() === '') return undefined;
  const trimmed = text.trim();
  switch (parameter.type) {
    case 'integer':
      return /^[+-]?\d+$/.test(trimmed) && Number.isSafeInteger(Number(trimmed))
        ? Number(trimmed)
        : undefined;
    case 'number':
      return Number.isFinite(Number(trimmed)) ? Number(trimmed) : undefined;
    case 'choice':
      return parameter.choices.includes(text) ? text : undefined;
    default:
      return text;
  }
}

/**
 * The command line and variables a run would get from a form as it is filled. A field the run
 * needs but that is empty, or does not fit, shows as `<label>`, so the line always reads in full.
 * Nothing is looked up on disk: the interpreter and the program are written as the file names them.
 */
export function previewCommand(manifest: DeclaredManifest, form: FormText): CommandPreview {
  const parameters: ToolParameter[] = [];
  const values: Record<string, ParameterValue> = {};
  for (const parameter of manifest.parameters) {
    const value = valueOf(parameter, form[parameter.name]);
    if (value !== undefined) {
      parameters.push(parameter);
      values[parameter.name] = value;
    } else if (
      parameter.required &&
      parameter.type !== 'boolean' &&
      parameter.default === undefined
    ) {
      // A stand-in text, so the line shows where the value goes.
      const { name, label, flag, env, stdin } = parameter;
      parameters.push({
        name,
        label,
        type: 'string',
        required: true,
        secret: false,
        stdin,
        ...(flag === undefined ? {} : { flag }),
        ...(env === undefined ? {} : { env }),
      });
      values[name] = `<${label}>`;
    } else {
      // Left empty, a run gets the default, or leaves the parameter out.
      parameters.push(parameter);
    }
  }

  const args = [...manifest.run.args, ...renderArguments(parameters, values)];
  const environment = Object.entries(renderEnvironment(parameters, values));
  const { program } = manifest.run;
  const commandLine =
    manifest.interpreter !== undefined
      ? programCommandLine(manifest.interpreter, [
          ...scriptInterpreterArguments(manifest.interpreter),
          program,
          ...args,
        ])
      : isBatchFile(program)
        ? batchCommandLine('cmd.exe', program, args)
        : programCommandLine(program, args);
  return { commandLine, environment };
}
