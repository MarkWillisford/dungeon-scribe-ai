import type { EffectCondition } from '@/types/base';

export interface ConditionContext {
  armor: ReadonlyArray<{ type: string; equipped: boolean }>;
}

export class ConditionEvaluatorService {
  /**
   * Returns true if the given condition is satisfied for this context.
   * An absent condition (undefined) always evaluates to true.
   * Unrecognised condition types return false without throwing.
   */
  static evaluate(condition: EffectCondition | undefined, context: ConditionContext): boolean {
    if (!condition) return true;

    switch (condition.type) {
      case 'always':
        return true;

      case 'armor_type':
        return this.evaluateArmorType(condition, context);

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

  private static evaluateArmorType(condition: EffectCondition, context: ConditionContext): boolean {
    const maxArmor = condition.params.maxArmor as string | undefined;

    const equippedArmor = context.armor.filter((a) => a.equipped);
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
}
