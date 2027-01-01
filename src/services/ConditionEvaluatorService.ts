import type { Character } from '@/types';
import type { EffectCondition } from '@/types/base';

export class ConditionEvaluatorService {
  /**
   * Returns true if the given condition is satisfied for this character.
   * An absent condition (undefined) always evaluates to true.
   * Unrecognised condition types return false without throwing.
   */
  static evaluate(condition: EffectCondition | undefined, character: Character): boolean {
    if (!condition) return true;

    switch (condition.type) {
      case 'always':
        return true;

      case 'armor_type':
        return this.evaluateArmorType(condition, character);

      // Condition types not yet implemented — pass through so existing
      // conditional bonuses (e.g. Startoss Style) remain active and
      // show as conditional in the breakdown rather than being dropped.
      case 'weapon_type':
      case 'weapon_group':
      case 'range':
      case 'target_type':
      case 'custom':
        return true;

      default:
        return false;
    }
  }

  private static evaluateArmorType(condition: EffectCondition, character: Character): boolean {
    const maxArmor = condition.params.maxArmor as string | undefined;

    // Reject unknown maxArmor values before the unarmored short-circuit so that
    // a malformed condition does not silently pass on an unarmored character.
    const knownValues = ['light', 'medium', 'heavy'];
    if (maxArmor !== undefined && !knownValues.includes(maxArmor)) {
      return false;
    }

    const equippedArmor = character.equipment.armor.filter((a) => a.equipped);
    if (equippedArmor.length === 0) {
      // Unarmored satisfies light/medium/heavy/undefined armor_type conditions
      return true;
    }

    const armorWeight = (type: string): number => {
      if (type === 'light') return 0;
      if (type === 'medium') return 1;
      if (type === 'heavy') return 2;
      return 2;
    };

    const maxEquippedWeight = Math.max(...equippedArmor.map((a) => armorWeight(a.type)));

    if (maxArmor === 'light') return maxEquippedWeight === 0;
    if (maxArmor === 'medium') return maxEquippedWeight <= 1;
    if (maxArmor === 'heavy' || maxArmor === undefined) return true;
    return false;
  }
}
