import type { ValueChoice } from './values.js';

/**
 * Where a value picked for an expression goes: after an operator, or a comma or bracket that
 * waits for a value, it is added; otherwise it replaces the last value, so a second pick corrects
 * the first.
 */

/** An expression that ends waiting for a value: after an operator, `(` or `,`. */
const WAITING = /(?:==|!=|<=|>=|[<>+\-*/%(,]|\b(?:and|or|not))\s*$/;
/** A value at the end: a name, a number, or a text in quotes. */
const LAST_VALUE = /(?:[A-Za-z_][A-Za-z0-9_.-]*|\d+(?:\.\d+)?|"(?:[^"\\]|\\.)*")\s*$/;

/** Where the call that ends `text` with `)` starts, its function's name included. */
function callStart(text: string): number | undefined {
  let depth = 0;
  let quoted = false;
  for (let at = text.length - 1; at >= 0; at -= 1) {
    const char = text.charAt(at);
    if (quoted) {
      if (char === '"' && text.charAt(at - 1) !== '\\') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === ')') depth += 1;
    else if (char === '(') {
      depth -= 1;
      if (depth === 0) {
        const name = /[A-Za-z_][A-Za-z0-9_]*\s*$/.exec(text.slice(0, at));
        return name === null ? at : at - name[0].length;
      }
    }
  }
  return undefined;
}

/** `text` with `picked` added after its last operator, or in place of its last value. */
export function withPicked(text: string, picked: string): string {
  const kept = text.trimEnd();
  if (kept === '') return picked;
  if (WAITING.test(kept)) return `${kept}${kept.endsWith('(') ? '' : ' '}${picked}`;
  if (kept.endsWith(')')) {
    const start = callStart(kept);
    if (start !== undefined) return `${kept.slice(0, start)}${picked}`;
  }
  const last = LAST_VALUE.exec(kept);
  return last === null ? `${kept} ${picked}` : `${kept.slice(0, last.index)}${picked}`;
}

/** Stands for a picked value, to tell whether a pick takes the place of the whole expression. */
const PICKED = '\u0000';

/**
 * Whether a value picked into `text` becomes the whole expression, so that it has to fit the field
 * on its own. A value added after an operator, or in place of the last one of several, only has to
 * fit what is around it.
 */
export function picksWhole(text: string): boolean {
  return withPicked(text, PICKED) === PICKED;
}

/** `choices` as a pick into `text` offers them: as they fit the field, or all of them. */
export function choicesForPick(
  choices: readonly ValueChoice[],
  text: string | undefined,
): readonly ValueChoice[] {
  if (text === undefined || picksWhole(text)) return choices;
  return choices.map((choice) => (choice.fits ? choice : { ...choice, fits: true }));
}
