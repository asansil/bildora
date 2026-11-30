import { PATH_EXTENSION_PATTERN, PATH_EXTENSIONS_MAX } from '@bildora/protocol';

/** Extensions typed as `log, txt`, `.log` or `*.log`, without repeats and without the dot. */
export function extensionsOf(text: string): readonly string[] {
  const words = text
    .split(/[\s,;]+/)
    .map((word) => word.replace(/^\*?\./, '').toLowerCase())
    .filter((word) => PATH_EXTENSION_PATTERN.test(word));
  return [...new Set(words)].slice(0, PATH_EXTENSIONS_MAX);
}
