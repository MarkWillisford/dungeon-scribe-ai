import { parseBlockers } from '../../.sandcastle/parseBlockers';

// Regression tests for issue #445:
// parseBlockers must not treat non-blocker references (Related:, None, See also:,
// Found during:) in the Blocked by section as actual blockers.

describe('parseBlockers', () => {
  // Concrete repro from issue #445: issue #423's exact Blocked by section
  it('returns empty array when section says None with a Related reference (#445 repro)', () => {
    const body = [
      '## Blocked by',
      '',
      'None - can start immediately',
      '',
      'Related: #182 (multiple independent sessions).',
    ].join('\n');
    expect(parseBlockers(body)).toEqual([]);
  });

  it('returns empty array when section just says None', () => {
    const body = '## Blocked by\n\nNone';
    expect(parseBlockers(body)).toEqual([]);
  });

  it('does not treat Related: references as blockers', () => {
    const body = '## Blocked by\n\nRelated: #182 (some context)';
    expect(parseBlockers(body)).toEqual([]);
  });

  it('does not treat See also references as blockers', () => {
    const body = '## Blocked by\n\nSee also: #100';
    expect(parseBlockers(body)).toEqual([]);
  });

  it('does not treat Found during references as blockers', () => {
    const body = '## Blocked by\n\nFound during: #200';
    expect(parseBlockers(body)).toEqual([]);
  });

  // Real blocker formats that MUST still block (from issues #394, #403, #404)
  it('extracts real blockers from dash list items', () => {
    const body = [
      '## Blocked by',
      '',
      '- #402',
      '- #389 — the condition evaluator must exist',
    ].join('\n');
    expect(parseBlockers(body)).toEqual([402, 389]);
  });

  it('extracts real blockers when followed by another section', () => {
    const body = [
      '## Blocked by',
      '',
      '- #402',
      '',
      '## Acceptance criteria',
      '',
      'Some criteria',
    ].join('\n');
    expect(parseBlockers(body)).toEqual([402]);
  });

  it('handles mixed list items and Related lines, only extracting list items', () => {
    const body = ['## Blocked by', '', '- #402', 'Related: #182 (context note)'].join('\n');
    expect(parseBlockers(body)).toEqual([402]);
  });

  it('returns empty array when no Blocked by section exists', () => {
    expect(parseBlockers('No blocked by section here')).toEqual([]);
  });
});
