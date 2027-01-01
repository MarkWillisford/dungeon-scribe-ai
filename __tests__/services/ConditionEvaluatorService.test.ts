import { ConditionEvaluatorService } from '@services/ConditionEvaluatorService';
import type { ConditionContext } from '@services/ConditionEvaluatorService';
import type { EffectCondition } from '@/types/base';

const noArmor: ConditionContext = { armor: [] };

const lightArmor: ConditionContext = {
  armor: [{ type: 'light', equipped: true }],
};

const mediumArmor: ConditionContext = {
  armor: [{ type: 'medium', equipped: true }],
};

const heavyArmor: ConditionContext = {
  armor: [{ type: 'heavy', equipped: true }],
};

const heavyUnequipped: ConditionContext = {
  armor: [{ type: 'heavy', equipped: false }],
};

const lightOnlyCondition: EffectCondition = {
  type: 'armor_type',
  params: { maxArmor: 'light' },
  description: 'While wearing light or no armor',
};

describe('ConditionEvaluatorService', () => {
  describe('evaluate', () => {
    test('undefined condition always evaluates to true', () => {
      expect(ConditionEvaluatorService.evaluate(undefined, noArmor)).toBe(true);
    });

    test('always condition evaluates to true', () => {
      const condition: EffectCondition = {
        type: 'always',
        params: {},
        description: 'Always active',
      };
      expect(ConditionEvaluatorService.evaluate(condition, noArmor)).toBe(true);
    });

    describe('armor_type condition', () => {
      test('applies when unarmored (no equipped armor)', () => {
        expect(ConditionEvaluatorService.evaluate(lightOnlyCondition, noArmor)).toBe(true);
      });

      test('applies when wearing light armor', () => {
        expect(ConditionEvaluatorService.evaluate(lightOnlyCondition, lightArmor)).toBe(true);
      });

      test('does not apply when wearing medium armor', () => {
        expect(ConditionEvaluatorService.evaluate(lightOnlyCondition, mediumArmor)).toBe(false);
      });

      test('does not apply when wearing heavy armor', () => {
        expect(ConditionEvaluatorService.evaluate(lightOnlyCondition, heavyArmor)).toBe(false);
      });

      test('unequipped armor is ignored', () => {
        expect(ConditionEvaluatorService.evaluate(lightOnlyCondition, heavyUnequipped)).toBe(true);
      });

      test('unrecognised maxArmor value rejects the condition', () => {
        const condition: EffectCondition = {
          type: 'armor_type',
          params: { maxArmor: 'ligth' },
          description: 'Typo in maxArmor',
        };
        expect(ConditionEvaluatorService.evaluate(condition, lightArmor)).toBe(false);
      });
    });

    describe('unrecognised condition types', () => {
      test('weapon_type condition does not throw and passes through (returns true)', () => {
        const condition: EffectCondition = {
          type: 'weapon_type',
          params: { weaponType: 'longsword' },
          description: 'While using a longsword',
        };
        expect(() => ConditionEvaluatorService.evaluate(condition, noArmor)).not.toThrow();
        expect(ConditionEvaluatorService.evaluate(condition, noArmor)).toBe(true);
      });

      test('weapon_group condition does not throw and passes through (returns true)', () => {
        const condition: EffectCondition = {
          type: 'weapon_group',
          params: { group: 'blades_light' },
          description: 'While using a light blade',
        };
        expect(() => ConditionEvaluatorService.evaluate(condition, noArmor)).not.toThrow();
        expect(ConditionEvaluatorService.evaluate(condition, noArmor)).toBe(true);
      });

      test('custom condition does not throw and passes through (returns true)', () => {
        const condition: EffectCondition = {
          type: 'custom',
          params: {},
          description: 'Some custom condition',
        };
        expect(() => ConditionEvaluatorService.evaluate(condition, noArmor)).not.toThrow();
        expect(ConditionEvaluatorService.evaluate(condition, noArmor)).toBe(true);
      });
    });
  });
});
