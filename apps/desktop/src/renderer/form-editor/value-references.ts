/** What a value field can refer to: a parameter of the form, or a path variable of this computer. */
export type ReferenceKind = 'params' | 'paths';

/** Something `{` offers in a value field, and what its chip shows. */
export interface ReferenceChoice {
  readonly kind: ReferenceKind;
  readonly name: string;
  /** The parameter's label, or the path variable's value on this computer. */
  readonly label: string;
}

export type ValuePart =
  | { readonly text: string }
  | { readonly kind: ReferenceKind; readonly name: string; readonly reference: string };

const REFERENCE_PATTERN = /\{\{(params|paths)\.([a-zA-Z][a-zA-Z0-9_-]*)\}\}/g;
/** What follows `{` while the person types a name: letters, digits, `_`, `-` and `.`. */
const TYPED_PATTERN = /\{([a-zA-Z0-9_.-]*)$/;
/** Suggestions shown at once. */
const CHOICES_MAX = 8;

/** How the file writes a reference. */
export function referenceText(kind: ReferenceKind, name: string): string {
  return `{{${kind}.${name}}}`;
}

/** Splits a value into its plain text and its references, in order. */
export function valueParts(value: string): ValuePart[] {
  const parts: ValuePart[] = [];
  let at = 0;
  for (const match of value.matchAll(REFERENCE_PATTERN)) {
    const [reference, kind, name] = match;
    if (match.index > at) parts.push({ text: value.slice(at, match.index) });
    parts.push({ kind: kind as ReferenceKind, name: name ?? '', reference });
    at = match.index + reference.length;
  }
  if (at < value.length) parts.push({ text: value.slice(at) });
  return parts;
}

/** The name typed after the last `{` before the caret, or nothing when no `{` is being typed. */
export function typedName(
  before: string,
): { readonly name: string; readonly start: number } | undefined {
  const match = TYPED_PATTERN.exec(before);
  return match === null ? undefined : { name: match[1] ?? '', start: match.index };
}

/** A name may be typed with its kind, such as `paths.photos`, which then limits the choices. */
function split(typed: string): { readonly kind?: ReferenceKind; readonly name: string } {
  const dot = typed.indexOf('.');
  const kind = typed.slice(0, dot);
  return dot !== -1 && (kind === 'params' || kind === 'paths')
    ? { kind, name: typed.slice(dot + 1) }
    : { name: typed };
}

/**
 * The choices for what is typed after `{`: names that start with it first, then names and labels
 * that hold it, parameters before path variables, as many as the list shows.
 */
export function matchingChoices(
  typed: string,
  choices: readonly ReferenceChoice[],
): ReferenceChoice[] {
  const { kind, name } = split(typed);
  const lower = name.toLowerCase();
  const fits = choices.filter((choice) => kind === undefined || choice.kind === kind);
  const starts = fits.filter((choice) => choice.name.toLowerCase().startsWith(lower));
  const holds = fits.filter(
    (choice) =>
      !starts.includes(choice) &&
      (choice.name.toLowerCase().includes(lower) || choice.label.toLowerCase().includes(lower)),
  );
  const order = (choice: ReferenceChoice) => (choice.kind === 'params' ? 0 : 1);
  return [...starts, ...holds]
    .map((choice, index) => ({ choice, index }))
    .sort((a, b) => order(a.choice) - order(b.choice) || a.index - b.index)
    .slice(0, CHOICES_MAX)
    .map(({ choice }) => choice);
}

/** The choice a whole typed name means, for `}` to close it; a parameter wins over a path variable. */
export function exactChoice(
  typed: string,
  choices: readonly ReferenceChoice[],
): ReferenceChoice | undefined {
  const { kind, name } = split(typed);
  const fits = choices.filter(
    (choice) => choice.name === name && (kind === undefined || choice.kind === kind),
  );
  return fits.find((choice) => choice.kind === 'params') ?? fits[0];
}
