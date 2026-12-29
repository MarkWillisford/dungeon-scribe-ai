// Extract #NNN references from the "Blocked by" section of an issue body.
// Only lines that are markdown list items (-, *, +, or ordered) count as blockers.
// Plain-text lines (None, Related:, See also:, Found during:, etc.) are ignored.
// Fenced (```) and indented (4-space / tab) code blocks are stripped before parsing.
export function parseBlockers(body: string): number[] {
  const match = body.match(/##\s*Blocked by\s*\n([\s\S]*?)(?:\n##|$)/i);
  if (!match) return [];
  const section = match[1]
    .replace(/```[\s\S]*?```/g, '')
    .replace(/^(?: {4}|\t).+$/gm, '');
  return section
    .split('\n')
    .filter((line) => /^\s*[-*+]\s/.test(line) || /^\s*\d+\.\s/.test(line))
    .flatMap((line) => [...line.matchAll(/#(\d+)/g)].map((m) => parseInt(m[1], 10)));
}
