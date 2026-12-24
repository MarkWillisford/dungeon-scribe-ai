import type { PreparedSpell } from '@/types/spells';

/**
 * Returns a stable string key for a prepared spell entry.
 * The key is derived from spell properties rather than array index,
 * so it survives list reordering, insertion, or deletion.
 *
 * Format: "{name}|{level}|{className}|{domain}"
 */
export function preparedSpellKey(spell: PreparedSpell): string {
  const level = spell.classLevels[spell.className.toLowerCase()] ?? 0;
  return `${spell.name}|${level}|${spell.className}|${spell.domain ?? ''}`;
}

/**
 * Migrates a legacy index-keyed cast map to the stable-key format.
 *
 * Legacy sessions stored cast marks as `{ "0": true, "1": false }` (numeric
 * string keys pointing into the prepared spells array). New sessions use
 * `preparedSpellKey(spell)` as the key and a numeric cast count as the value.
 *
 * Each key is migrated individually: numeric keys are converted to stable spell
 * keys; non-numeric keys are already stable and are passed through with value
 * normalisation. This handles mixed maps written by older clients into a
 * partially-migrated session.
 *
 * Legacy boolean `true` maps to the spell's full prepared count so that a spell
 * marked fully-cast in the old UI is still shown as fully cast after migration.
 *
 * This must be called at the app layer (Play screen / session load) where both
 * the session document and the character's prepared spells are available.
 */
export function migrateIndexKeyedCastMarks(
  preparedSpells: PreparedSpell[],
  legacy: Record<string, boolean | number>,
): Record<string, number> {
  const keys = Object.keys(legacy);
  if (keys.length === 0) return {};

  const result: Record<string, number> = {};
  for (const [k, v] of Object.entries(legacy)) {
    if (/^\d+$/.test(k)) {
      const spell = preparedSpells[parseInt(k, 10)];
      if (spell) {
        const stableKey = preparedSpellKey(spell);
        const count = typeof v === 'boolean' ? (v ? spell.prepared : 0) : v;
        result[stableKey] = (result[stableKey] ?? 0) + count;
      }
    } else {
      result[k] = typeof v === 'boolean' ? (v ? 1 : 0) : v;
    }
  }
  return result;
}
