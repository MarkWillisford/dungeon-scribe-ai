import type { ClassFeature } from '@/types/classes';
import type { ArchetypeData, ClassFeatureData } from '@/data/classes/types';

export interface ArchetypeResolution {
  features: ClassFeature[];
  conflicts: [];
  maxSafeLevel: number;
  status: 'clean';
}

// ---------------------------------------------------------------------------
// Normalizer
// ---------------------------------------------------------------------------

/**
 * Normalizes a feature name string for comparison:
 *   1. Lowercase and trim
 *   2. Strip dice-roll suffixes (e.g. "Channel Energy 1d6" → "channel energy")
 *   3. Strip the literal string "(partial)" and trim again
 *   4. Strip a trailing "s" for plural/singular normalization
 */
export function normalizeFeatureName(name: string): string {
  let n = name.toLowerCase().trim();
  n = n.replace(/\s+\d+d\d+$/i, '').trim();
  n = n.replace(/\s*\(partial\)\s*/gi, '').trim();
  if (n.endsWith('s')) {
    n = n.slice(0, -1);
  }
  return n;
}

// ---------------------------------------------------------------------------
// Level set parsing
// ---------------------------------------------------------------------------

export interface ParsedFeatureRef {
  root: string;
  levels: Set<number> | null; // null = covers all levels
}

const ORDINAL_TO_NUMBER: Record<string, number> = {
  '1st': 1,
  '2nd': 2,
  '3rd': 3,
  '4th': 4,
  '5th': 5,
  '6th': 6,
  '7th': 7,
  '8th': 8,
  '9th': 9,
  '10th': 10,
  '11th': 11,
  '12th': 12,
  '13th': 13,
  '14th': 14,
  '15th': 15,
  '16th': 16,
  '17th': 17,
  '18th': 18,
  '19th': 19,
  '20th': 20,
};

const ORDINAL_RE = /^\d+(?:st|nd|rd|th)$/i;

function isOrdinalOnlyParen(content: string): boolean {
  const parts = content.split(',').map((s) => s.trim());
  return parts.length > 0 && parts.every((s) => ORDINAL_RE.test(s));
}

/**
 * Parses a feature reference string into a normalized root name and an
 * optional level set. A trailing parenthetical that contains only comma-
 * separated ordinals (e.g. "(2nd, 6th, 10th)") is treated as a level list
 * and stripped from the root. Any other parenthetical (slot qualifier or
 * inline note) is left in the name and the entry covers all levels.
 */
export function parseFeatureRef(featureName: string): ParsedFeatureRef {
  const match = featureName.match(/^(.*?)\s*\(([^)]+)\)$/);
  if (match && isOrdinalOnlyParen(match[2])) {
    const levels = new Set(
      match[2]
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .map((s) => ORDINAL_TO_NUMBER[s] ?? parseInt(s, 10))
        .filter((n) => !isNaN(n)),
    );
    return { root: normalizeFeatureName(match[1]), levels };
  }
  return { root: normalizeFeatureName(featureName), levels: null };
}

// ---------------------------------------------------------------------------
// Gate check
// ---------------------------------------------------------------------------

export interface GateCheckResult {
  passed: boolean;
  unresolvable?: string; // the feature ref that did not resolve
}

/**
 * Verifies that every entry in the archetype's replacedFeatures and
 * modifiedFeatures resolves — after normalization — to a feature present in
 * the base class feature list.
 */
export function checkGate(
  archetype: { replacedFeatures: string[]; modifiedFeatures: string[] },
  baseClassFeatureNames: string[],
): GateCheckResult {
  const normalizedBaseNames = new Set(baseClassFeatureNames.map(normalizeFeatureName));
  const featuresToCheck = [...archetype.replacedFeatures, ...archetype.modifiedFeatures];

  for (const featureRef of featuresToCheck) {
    const { root } = parseFeatureRef(featureRef);
    if (!normalizedBaseNames.has(root)) {
      // Fallback: strip any parenthetical annotation so "Spells (domain spells only)"
      // can resolve against a "Spells" base feature without disabling valid archetypes.
      const prefix = normalizeFeatureName(featureRef.replace(/\s*\([^)]+\)$/, '').trim());
      if (!normalizedBaseNames.has(prefix)) {
        return { passed: false, unresolvable: featureRef };
      }
    }
  }
  return { passed: true };
}

// ---------------------------------------------------------------------------
// Clash detection
// ---------------------------------------------------------------------------

export interface ClashConflict {
  feature: string; // normalized feature root that clashed
  withArchetype: string; // name of the existing archetype involved
}

export interface ClashCheckResult {
  status: 'clean' | 'clash-hardblock';
  conflicts: ClashConflict[];
}

function levelSetsIntersect(a: Set<number> | null, b: Set<number> | null): boolean {
  if (a === null || b === null) return true;
  for (const level of a) {
    if (b.has(level)) return true;
  }
  return false;
}

/**
 * Checks whether an incoming archetype clashes with any already-stored
 * archetype. Both replacedFeatures and modifiedFeatures participate equally.
 * Two archetypes clash when any normalized feature root matches and the
 * corresponding level sets intersect (null covers all levels).
 */
export function checkClash(
  incoming: { replacedFeatures: string[]; modifiedFeatures: string[] },
  existing: Array<{ name: string; replacedFeatures: string[]; modifiedFeatures: string[] }>,
): ClashCheckResult {
  if (existing.length === 0) {
    return { status: 'clean', conflicts: [] };
  }

  const incomingRefs = [...incoming.replacedFeatures, ...incoming.modifiedFeatures].map(
    parseFeatureRef,
  );

  const conflicts: ClashConflict[] = [];
  const seen = new Set<string>();

  for (const existingArchetype of existing) {
    const existingRefs = [
      ...existingArchetype.replacedFeatures,
      ...existingArchetype.modifiedFeatures,
    ].map(parseFeatureRef);

    for (const inRef of incomingRefs) {
      for (const exRef of existingRefs) {
        if (inRef.root === exRef.root && levelSetsIntersect(inRef.levels, exRef.levels)) {
          const key = `${inRef.root}::${existingArchetype.name}`;
          if (!seen.has(key)) {
            seen.add(key);
            conflicts.push({ feature: inRef.root, withArchetype: existingArchetype.name });
          }
        }
      }
    }
  }

  return {
    status: conflicts.length > 0 ? 'clash-hardblock' : 'clean',
    conflicts,
  };
}

// ---------------------------------------------------------------------------
// Feature resolver
// ---------------------------------------------------------------------------

/**
 * Maps a ClassFeatureData (catalog shape) onto the ClassFeature shape stored
 * on a character's ClassEntry. All fields are transferred directly; `effects`
 * defaults to an empty array when absent.
 */
function featureDataToFeature(data: ClassFeatureData): ClassFeature {
  return {
    id: data.id,
    name: data.name,
    description: data.description,
    shortDescription: data.shortDescription,
    activationMode: data.activationMode,
    level: data.level,
    effects: data.effects ?? [],
    resourcePool: data.resourcePool,
    activationCost: data.activationCost,
    maintenanceCost: data.maintenanceCost,
  };
}

/**
 * Pure function. Takes the class entry's current feature list and an archetype
 * and returns the merged result:
 *   - features named in replacedFeatures are removed (exact name match)
 *   - newFeatures are appended
 *   - modifiedFeatures are left in place (rename/tweak logic is a later slice)
 *
 * Returns a resolution object with 'clean' status and no conflicts (clash
 * detection is handled separately via checkClash).
 */
export function resolveArchetype(
  baseFeatures: ClassFeature[],
  archetype: ArchetypeData,
): ArchetypeResolution {
  const replaced = new Set(archetype.replacedFeatures.map((r) => parseFeatureRef(r).root));
  const filtered = baseFeatures.filter((f) => !replaced.has(normalizeFeatureName(f.name)));
  const added = archetype.newFeatures.map(featureDataToFeature);
  return {
    features: [...filtered, ...added],
    conflicts: [],
    maxSafeLevel: 20,
    status: 'clean',
  };
}
