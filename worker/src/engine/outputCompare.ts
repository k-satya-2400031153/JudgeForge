/** Normalises line endings and trailing whitespace so cosmetic differences never cause a WA. */
export function normalizeOutput(s: string): string {
  const lines = s.replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/[ \t]+$/, ''));
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines.join('\n');
}

export function outputsMatch(actual: string, expected: string): boolean {
  return normalizeOutput(actual) === normalizeOutput(expected);
}

/** Cuts text to at most `max` characters, appending a marker when truncated. */
export function truncateText(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max)}\n...[truncated ${s.length - max} chars]`;
}
