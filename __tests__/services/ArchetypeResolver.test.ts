import {
  resolveArchetype,
  normalizeFeatureName,
  parseFeatureRef,
  checkGate,
  checkClash,
  type ArchetypeResolution,
  type ClashCheckResult,
  type GateCheckResult,
} from '@services/ArchetypeResolver';
import type { ClassFeature } from '@/types/classes';
import type { ArchetypeData } from '@/data/classes/types';
import { BABProgression, SaveProgression } from '@/types/base';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function makeFeature(name: string, level = 1, description = ''): ClassFeature {
  return { name, level, description, effects: [] };
}

function makeArchetype(overrides: Partial<ArchetypeData> = {}): ArchetypeData {
  return {
    name: 'Test Archetype',
    className: 'Fighter',
    description: 'A test archetype.',
    replacedFeatures: [],
    modifiedFeatures: [],
    newFeatures: [],
    source: 'Test Source',
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// normalizeFeatureName
// ---------------------------------------------------------------------------

describe('normalizeFeatureName', () => {
  it('lowercases and trims', () => {
    expect(normalizeFeatureName('  Bravery  ')).toBe('bravery');
  });

  it('strips dice-roll suffixes', () => {
    expect(normalizeFeatureName('Channel Energy 1d6')).toBe('channel energy');
    expect(normalizeFeatureName('Sneak Attack 3d6')).toBe('sneak attack');
  });

  it('strips (partial) and trims', () => {
    expect(normalizeFeatureName('Arcane Reservoir (partial)')).toBe('arcane reservoir');
    expect(normalizeFeatureName('Spells (partial)')).toBe('spell');
  });

  it('strips a trailing s for plural normalization', () => {
    expect(normalizeFeatureName('Rage Powers')).toBe('rage power');
    expect(normalizeFeatureName('Arcanist Exploits')).toBe('arcanist exploit');
  });

  it('does not strip s from words that do not end in s', () => {
    expect(normalizeFeatureName('Bravery')).toBe('bravery');
    expect(normalizeFeatureName('Rage')).toBe('rage');
  });

  it('handles combined transforms: dice suffix + partial + trailing s', () => {
    expect(normalizeFeatureName('Powers (partial) 2d6')).toBe('power');
  });
});

// ---------------------------------------------------------------------------
// parseFeatureRef
// ---------------------------------------------------------------------------

describe('parseFeatureRef', () => {
  it('returns null levels when there is no parenthetical', () => {
    const ref = parseFeatureRef('Bravery');
    expect(ref.root).toBe('bravery');
    expect(ref.levels).toBeNull();
  });

  it('extracts level set from an ordinal-only parenthetical', () => {
    const ref = parseFeatureRef('Rage Power (2nd, 6th, 10th)');
    expect(ref.root).toBe('rage power');
    expect(ref.levels).toEqual(new Set([2, 6, 10]));
  });

  it('extracts a single-ordinal level set', () => {
    const ref = parseFeatureRef('Armor Training (3rd)');
    expect(ref.root).toBe('armor training');
    expect(ref.levels).toEqual(new Set([3]));
  });

  it('keeps non-ordinal parentheticals in the root (slot qualifier)', () => {
    const ref = parseFeatureRef('Domain (1st domain)');
    expect(ref.root).toBe('domain (1st domain)');
    expect(ref.levels).toBeNull();
  });

  it('two different slot qualifiers produce different roots and do not clash', () => {
    const a = parseFeatureRef('Domain (1st domain)');
    const b = parseFeatureRef('Domain (2nd domain)');
    expect(a.root).not.toBe(b.root);
  });

  it('strips (partial) via normalizeFeatureName when no ordinal paren', () => {
    const ref = parseFeatureRef('Arcane Reservoir (partial)');
    expect(ref.root).toBe('arcane reservoir');
    expect(ref.levels).toBeNull();
  });

  it('handles full ordinal list from archetype data', () => {
    const ref = parseFeatureRef(
      'Arcanist Exploits (4th, 6th, 8th, 10th, 12th, 14th, 16th, 18th, 20th)',
    );
    expect(ref.root).toBe('arcanist exploit');
    expect(ref.levels).toEqual(new Set([4, 6, 8, 10, 12, 14, 16, 18, 20]));
  });
});

// ---------------------------------------------------------------------------
// checkGate
// ---------------------------------------------------------------------------

describe('checkGate', () => {
  const baseFeatureNames = ['Bravery', 'Armor Training 1', 'Weapon Training 1', 'Rage Powers'];

  it('passes when replacedFeatures and modifiedFeatures are both empty', () => {
    const result = checkGate({ replacedFeatures: [], modifiedFeatures: [] }, baseFeatureNames);
    expect(result.passed).toBe(true);
    expect(result.unresolvable).toBeUndefined();
  });

  it('passes when all replacedFeatures resolve against the base list', () => {
    const result = checkGate(
      { replacedFeatures: ['Bravery', 'Armor Training 1'], modifiedFeatures: [] },
      baseFeatureNames,
    );
    expect(result.passed).toBe(true);
  });

  it('passes when all modifiedFeatures resolve', () => {
    const result = checkGate(
      { replacedFeatures: [], modifiedFeatures: ['Weapon Training 1'] },
      baseFeatureNames,
    );
    expect(result.passed).toBe(true);
  });

  it('passes when feature uses plural form but base uses singular (trailing-s strip)', () => {
    const result = checkGate(
      { replacedFeatures: ['Rage Powers'], modifiedFeatures: [] },
      baseFeatureNames,
    );
    expect(result.passed).toBe(true);
  });

  it('passes for level-qualified features whose root matches', () => {
    const result = checkGate(
      { replacedFeatures: ['Rage Powers (2nd, 6th, 10th)'], modifiedFeatures: [] },
      ['Rage Power', 'Rage Powers'],
    );
    expect(result.passed).toBe(true);
  });

  it('fails when a replacedFeature does not resolve', () => {
    const result = checkGate(
      { replacedFeatures: ['Nonexistent Feature'], modifiedFeatures: [] },
      baseFeatureNames,
    );
    expect(result.passed).toBe(false);
    expect(result.unresolvable).toBe('Nonexistent Feature');
  });

  it('fails when a modifiedFeature does not resolve', () => {
    const result = checkGate(
      { replacedFeatures: [], modifiedFeatures: ['Made Up Thing'] },
      baseFeatureNames,
    );
    expect(result.passed).toBe(false);
    expect(result.unresolvable).toBe('Made Up Thing');
  });

  it('reports the first unresolvable feature name', () => {
    const result = checkGate(
      { replacedFeatures: ['Bad Feature A', 'Bad Feature B'], modifiedFeatures: [] },
      baseFeatureNames,
    );
    expect(result.unresolvable).toBe('Bad Feature A');
  });
});

// ---------------------------------------------------------------------------
// checkClash
// ---------------------------------------------------------------------------

describe('checkClash', () => {
  it('returns clean when existing is empty', () => {
    const incoming = makeArchetype({ replacedFeatures: ['Bravery'] });
    const result = checkClash(incoming, []);
    expect(result.status).toBe('clean');
    expect(result.conflicts).toEqual([]);
  });

  it('returns clean when features do not overlap', () => {
    const incoming = makeArchetype({ replacedFeatures: ['Weapon Training 1'] });
    const existing = [
      {
        name: 'Other Archetype',
        replacedFeatures: ['Bravery'],
        modifiedFeatures: [],
      },
    ];
    const result = checkClash(incoming, existing);
    expect(result.status).toBe('clean');
  });

  it('returns clash-hardblock when replacedFeatures overlap', () => {
    const incoming = makeArchetype({ replacedFeatures: ['Bravery', 'Armor Training 1'] });
    const existing = [
      {
        name: 'Existing Archetype',
        replacedFeatures: ['Bravery'],
        modifiedFeatures: [],
      },
    ];
    const result = checkClash(incoming, existing);
    expect(result.status).toBe('clash-hardblock');
    expect(result.conflicts).toHaveLength(1);
    expect(result.conflicts[0].feature).toBe('bravery');
    expect(result.conflicts[0].withArchetype).toBe('Existing Archetype');
  });

  it('returns clash-hardblock when modifiedFeatures overlap', () => {
    const incoming = makeArchetype({ modifiedFeatures: ['Weapon Mastery'] });
    const existing = [
      {
        name: 'Existing Archetype',
        replacedFeatures: [],
        modifiedFeatures: ['Weapon Mastery'],
      },
    ];
    const result = checkClash(incoming, existing);
    expect(result.status).toBe('clash-hardblock');
  });

  it('detects clash between replacedFeatures and modifiedFeatures across archetypes', () => {
    const incoming = makeArchetype({ replacedFeatures: ['Bravery'] });
    const existing = [
      {
        name: 'Other',
        replacedFeatures: [],
        modifiedFeatures: ['Bravery'],
      },
    ];
    const result = checkClash(incoming, existing);
    expect(result.status).toBe('clash-hardblock');
  });

  it('does NOT clash when level sets are non-overlapping', () => {
    const incoming = makeArchetype({
      replacedFeatures: ['Rage Power (4th, 8th, 12th)'],
    });
    const existing = [
      {
        name: 'Other',
        replacedFeatures: ['Rage Power (2nd, 6th, 10th)'],
        modifiedFeatures: [],
      },
    ];
    const result = checkClash(incoming, existing);
    expect(result.status).toBe('clean');
  });

  it('DOES clash when level sets intersect', () => {
    const incoming = makeArchetype({
      replacedFeatures: ['Rage Power (4th, 8th, 12th)'],
    });
    const existing = [
      {
        name: 'Other',
        replacedFeatures: ['Rage Power (8th, 16th)'],
        modifiedFeatures: [],
      },
    ];
    const result = checkClash(incoming, existing);
    expect(result.status).toBe('clash-hardblock');
  });

  it('DOES clash when one entry has no level qualifier (covers all levels)', () => {
    const incoming = makeArchetype({ replacedFeatures: ['Rage Power'] });
    const existing = [
      {
        name: 'Other',
        replacedFeatures: ['Rage Power (2nd, 6th)'],
        modifiedFeatures: [],
      },
    ];
    const result = checkClash(incoming, existing);
    expect(result.status).toBe('clash-hardblock');
  });

  it('does NOT clash when slot qualifiers differ (different roots)', () => {
    const incoming = makeArchetype({ replacedFeatures: ['Domain (1st domain)'] });
    const existing = [
      {
        name: 'Other',
        replacedFeatures: ['Domain (2nd domain)'],
        modifiedFeatures: [],
      },
    ];
    const result = checkClash(incoming, existing);
    expect(result.status).toBe('clean');
  });

  it('deduplicates conflicts — same archetype+feature reported once', () => {
    const incoming = makeArchetype({
      replacedFeatures: ['Bravery'],
      modifiedFeatures: ['Bravery'],
    });
    const existing = [
      {
        name: 'Other',
        replacedFeatures: ['Bravery'],
        modifiedFeatures: [],
      },
    ];
    const result = checkClash(incoming, existing);
    expect(result.conflicts.filter((c) => c.feature === 'bravery')).toHaveLength(1);
  });

  it('applies plural normalization when detecting clash', () => {
    const incoming = makeArchetype({ replacedFeatures: ['Rage Powers'] });
    const existing = [
      {
        name: 'Other',
        replacedFeatures: ['Rage Power'],
        modifiedFeatures: [],
      },
    ];
    const result = checkClash(incoming, existing);
    expect(result.status).toBe('clash-hardblock');
  });
});

// ---------------------------------------------------------------------------
// resolveArchetype (existing tests, unchanged)
// ---------------------------------------------------------------------------

describe('resolveArchetype', () => {
  it('returns all base features when archetype has no replacements or additions', () => {
    const base = [makeFeature('Bravery'), makeFeature('Armor Training 1', 3)];
    const archetype = makeArchetype();
    const result = resolveArchetype(base, archetype);
    expect(result.features).toHaveLength(2);
    expect(result.features.map((f) => f.name)).toEqual(['Bravery', 'Armor Training 1']);
  });

  it('removes features named in replacedFeatures (exact match)', () => {
    const base = [
      makeFeature('Bravery'),
      makeFeature('Armor Training 1', 3),
      makeFeature('Weapon Training 1', 5),
    ];
    const archetype = makeArchetype({ replacedFeatures: ['Bravery', 'Armor Training 1'] });
    const result = resolveArchetype(base, archetype);
    expect(result.features.map((f) => f.name)).toEqual(['Weapon Training 1']);
  });

  it('appends newFeatures to the filtered list', () => {
    const base = [makeFeature('Bravery')];
    const archetype = makeArchetype({
      replacedFeatures: ['Bravery'],
      newFeatures: [
        {
          name: 'Specialist Training',
          level: 1,
          description: 'An archetype feature.',
          effects: [],
        },
      ],
    });
    const result = resolveArchetype(base, archetype);
    expect(result.features).toHaveLength(1);
    expect(result.features[0].name).toBe('Specialist Training');
  });

  it('leaves features in modifiedFeatures in the list untouched', () => {
    const base = [makeFeature('Armor Training 1', 3)];
    const archetype = makeArchetype({ modifiedFeatures: ['Armor Training 1'] });
    const result = resolveArchetype(base, archetype);
    expect(result.features.map((f) => f.name)).toContain('Armor Training 1');
  });

  it('maps ClassFeatureData fields onto ClassFeature correctly', () => {
    const base: ClassFeature[] = [];
    const archetype = makeArchetype({
      newFeatures: [
        {
          name: 'Dodge Bonus',
          level: 1,
          description: 'You gain a +1 dodge bonus to AC.',
          shortDescription: '+1 dodge AC',
          activationMode: 'passive',
          effects: [{ type: 'flat', stat: 'ac', value: 1, bonusType: 'dodge' } as never],
        },
      ],
    });
    const result = resolveArchetype(base, archetype);
    const feat = result.features[0];
    expect(feat.name).toBe('Dodge Bonus');
    expect(feat.level).toBe(1);
    expect(feat.shortDescription).toBe('+1 dodge AC');
    expect(feat.activationMode).toBe('passive');
    expect(feat.effects).toEqual([{ type: 'flat', stat: 'ac', value: 1, bonusType: 'dodge' }]);
  });

  it('defaults effects to [] when ClassFeatureData.effects is undefined', () => {
    const base: ClassFeature[] = [];
    const archetype = makeArchetype({
      newFeatures: [
        {
          name: 'Some Feature',
          level: 2,
          description: 'No effects.',
          // effects deliberately omitted
        },
      ],
    });
    const result = resolveArchetype(base, archetype);
    expect(result.features[0].effects).toEqual([]);
  });

  it('always returns status clean, empty conflicts, and maxSafeLevel 20', () => {
    const result = resolveArchetype([], makeArchetype());
    expect(result.status).toBe('clean');
    expect(result.conflicts).toEqual([]);
    expect(result.maxSafeLevel).toBe(20);
  });

  it('does not mutate the input base features array', () => {
    const base = [makeFeature('Bravery')];
    const archetype = makeArchetype({
      replacedFeatures: ['Bravery'],
      newFeatures: [{ name: 'New', level: 1, description: '' }],
    });
    resolveArchetype(base, archetype);
    expect(base).toHaveLength(1);
    expect(base[0].name).toBe('Bravery');
  });
});
