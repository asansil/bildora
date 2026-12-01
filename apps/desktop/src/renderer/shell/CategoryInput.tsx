import { useId } from 'react';
import type { InputHTMLAttributes } from 'react';

interface CategoryInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'list'> {
  /** The categories installed tools use, offered as the person types. */
  readonly categories: readonly string[];
}

/**
 * A tool's category: free text, with the categories already in use offered as the person types,
 * so a tool joins an existing group instead of starting one with a slightly different name. Adding
 * a tool, its details, an import and the form editor all ask for it this way.
 */
export function CategoryInput({ categories, maxLength = 200, ...input }: CategoryInputProps) {
  const listId = useId();
  return (
    <>
      <input {...input} maxLength={maxLength} list={listId} />
      <datalist id={listId}>
        {categories.map((category) => (
          <option key={category} value={category} />
        ))}
      </datalist>
    </>
  );
}
