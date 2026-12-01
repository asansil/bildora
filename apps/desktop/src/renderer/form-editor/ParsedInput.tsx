import { useState } from 'react';
import type { InputHTMLAttributes } from 'react';

interface ParsedInputProps<T> extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'value' | 'onChange'
> {
  readonly value: T;
  readonly format: (value: T) => string;
  readonly parse: (text: string) => T;
  readonly onChange: (value: T) => void;
}

/**
 * A text box for a value that is not text, such as a number or a list. It keeps what the person
 * types, such as `1.` or `jpg, `, while it reads the same as the value, and shows the value again
 * when it changes from elsewhere.
 */
export function ParsedInput<T>({ value, format, parse, onChange, ...input }: ParsedInputProps<T>) {
  const [text, setText] = useState(() => format(value));
  const shown = format(parse(text)) === format(value) ? text : format(value);
  return (
    <input
      {...input}
      value={shown}
      onChange={(event) => {
        setText(event.target.value);
        onChange(parse(event.target.value));
      }}
    />
  );
}
