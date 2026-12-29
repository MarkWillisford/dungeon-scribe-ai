// Extract #NNN references from the "Blocked by" section of an issue body.
// Only lines that are markdown list items (starting with - or *) count as blockers.
// Plain-text lines (None, Related:, See also:, Found during:, etc.) are ignored.
export function parseBlockers(body: string): number[] {
  const match = body.match(/##\s*Blocked by\s*\n([\s\S]*?)(?:\n##|$)/i);
  if (!match) return [];
  return match[1]
    .split('\n')
    .filter((line) => /^\s*[-*]\s/.test(line))
    .flatMap((line) => [...line.matchAll(/#(\d+)/g)].map((m) => parseInt(m[1], 10)));
}
