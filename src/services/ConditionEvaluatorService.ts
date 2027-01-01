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

      case 'carried_load':
        return this.evaluateCarriedLoad(condition, character);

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

    const equippedArmor = character.equipment.armor.filter((a) => a.equipped);
    if (equippedArmor.length === 0) {
      // Unarmored — always satisfies any armor_type condition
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

  private static evaluateCarriedLoad(condition: EffectCondition, character: Character): boolean {
    const maxLoad = condition.params.maxLoad as string | undefined;
    const level = character.equipment.encumbranceLevel;

    // Encumbrance not tracked — treat as light load, condition passes
    if (level === undefined) return true;

    const loadRank = (l: string): number => {
      if (l === 'light') return 0;
      if (l === 'medium') return 1;
      if (l === 'heavy') return 2;
      if (l === 'overloaded') return 3;
      return 3;
    };

    if (maxLoad === 'light') return loadRank(level) === 0;
    if (maxLoad === 'medium') return loadRank(level) <= 1;
    if (maxLoad === 'heavy') return loadRank(level) <= 2;
    return false;
  }
}
