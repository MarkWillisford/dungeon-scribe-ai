import { ConditionEvaluatorService } from '@services/ConditionEvaluatorService';
import { CharacterService } from '@services/CharacterService';
import { GameDataService } from '@services/GameDataService';
import { StaticGameDataConnector } from '@services/StaticGameDataConnector';
import { Size, Alignment } from '@/types/base';
import type { EffectCondition } from '@/types/base';
import { EncumbranceLevel } from '@/types/equipment';
import type { Character } from '@/types';
import type { Race } from '@/types/race';
import { AbilityScoreMethod } from '@/types/character';

const mockRace: Race = {
  name: 'Human',
  sizeMod: Size.Medium,
  baseSpeed: 30,
  alternativeMovements: {},
  abilityModifiers: {},
  traits: [],
  languages: ['Common'],
  bonusLanguages: ['Any'],
};

async function createTestCharacter(): Promise<Character> {
  return CharacterService.createDefaultCharacter({
    name: 'Test',
    race: mockRace,
    selectedClass: 'Fighter',
    abilityScoreMethod: AbilityScoreMethod.PointBuy,
    abilityScores: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    alignment: Alignment.TrueNeutral,
  });
}

function withEquippedArmor(char: Character, type: 'light' | 'medium' | 'heavy'): Character {
  const c = JSON.parse(JSON.stringify(char)) as Character;
  c.equipment.armor = [
    {
      ...c.equipment.armor[0],
      type,
      acBonus: 2,
      equipped: true,
      name: `${type} armor`,
    } as (typeof c.equipment.armor)[0],
  ];
  return c;
}

function withNoArmor(char: Character): Character {
  const c = JSON.parse(JSON.stringify(char)) as Character;
  c.equipment.armor = [];
  return c;
}

function withEncumbranceLevel(char: Character, level: EncumbranceLevel | undefined): Character {
  const c = JSON.parse(JSON.stringify(char)) as Character;
  c.equipment.encumbranceSettings = { ...c.equipment.encumbranceSettings, enabled: true };
  c.equipment.encumbranceLevel = level;
  return c;
}

beforeAll(() => {
  GameDataService.setConnector(new StaticGameDataConnector());
});

describe('ConditionEvaluatorService', () => {
  describe('evaluate', () => {
    test('undefined condition always evaluates to true', async () => {
      const char = await createTestCharacter();
      expect(ConditionEvaluatorService.evaluate(undefined, char)).toBe(true);
    });

    test('always condition evaluates to true', async () => {
      const char = await createTestCharacter();
      const condition: EffectCondition = {
        type: 'always',
        params: {},
        description: 'Always active',
      };
      expect(ConditionEvaluatorService.evaluate(condition, char)).toBe(true);
    });

    describe('armor_type condition', () => {
      const lightOnlyCondition: EffectCondition = {
        type: 'armor_type',
        params: { maxArmor: 'light' },
        description: 'While wearing light or no armor',
      };

      test('applies when unarmored (no equipped armor)', async () => {
        const char = withNoArmor(await createTestCharacter());
        expect(ConditionEvaluatorService.evaluate(lightOnlyCondition, char)).toBe(true);
      });

      test('applies when wearing light armor', async () => {
        const char = withEquippedArmor(await createTestCharacter(), 'light');
        expect(ConditionEvaluatorService.evaluate(lightOnlyCondition, char)).toBe(true);
      });

      test('does not apply when wearing medium armor', async () => {
        const char = withEquippedArmor(await createTestCharacter(), 'medium');
        expect(ConditionEvaluatorService.evaluate(lightOnlyCondition, char)).toBe(false);
      });

      test('does not apply when wearing heavy armor', async () => {
        const char = withEquippedArmor(await createTestCharacter(), 'heavy');
        expect(ConditionEvaluatorService.evaluate(lightOnlyCondition, char)).toBe(false);
      });

      test('unequipped armor is ignored', async () => {
        const char = await createTestCharacter();
        const c = JSON.parse(JSON.stringify(char)) as Character;
        c.equipment.armor = [
          {
            ...c.equipment.armor[0],
            type: 'heavy',
            acBonus: 8,
            equipped: false,
            name: 'Full Plate (unequipped)',
          } as (typeof c.equipment.armor)[0],
        ];
        expect(ConditionEvaluatorService.evaluate(lightOnlyCondition, c)).toBe(true);
      });

      test('unrecognised maxArmor value rejects the condition', async () => {
        const char = withEquippedArmor(await createTestCharacter(), 'light');
        const condition: EffectCondition = {
          type: 'armor_type',
          params: { maxArmor: 'ligth' },
          description: 'Typo in maxArmor',
        };
        expect(ConditionEvaluatorService.evaluate(condition, char)).toBe(false);
      });
    });

    describe('carried_load condition', () => {
      const lightOnlyLoadCondition: EffectCondition = {
        type: 'carried_load',
        params: { maxLoad: 'light' },
        description: 'While carrying at most a light load',
      };

      test('applies when encumbrance is not tracked (level undefined)', async () => {
        const char = withEncumbranceLevel(await createTestCharacter(), undefined);
        expect(ConditionEvaluatorService.evaluate(lightOnlyLoadCondition, char)).toBe(true);
      });

      test('applies when carrying a light load', async () => {
        const char = withEncumbranceLevel(await createTestCharacter(), EncumbranceLevel.LIGHT);
        expect(ConditionEvaluatorService.evaluate(lightOnlyLoadCondition, char)).toBe(true);
      });

      test('does not apply when carrying a medium load', async () => {
        const char = withEncumbranceLevel(await createTestCharacter(), EncumbranceLevel.MEDIUM);
        expect(ConditionEvaluatorService.evaluate(lightOnlyLoadCondition, char)).toBe(false);
      });

      test('does not apply when carrying a heavy load', async () => {
        const char = withEncumbranceLevel(await createTestCharacter(), EncumbranceLevel.HEAVY);
        expect(ConditionEvaluatorService.evaluate(lightOnlyLoadCondition, char)).toBe(false);
      });

      test('does not apply when overloaded', async () => {
        const char = withEncumbranceLevel(await createTestCharacter(), EncumbranceLevel.OVERLOADED);
        expect(ConditionEvaluatorService.evaluate(lightOnlyLoadCondition, char)).toBe(false);
      });

      test('maxLoad medium allows light and medium but not heavy', async () => {
        const condition: EffectCondition = {
          type: 'carried_load',
          params: { maxLoad: 'medium' },
          description: 'While carrying at most a medium load',
        };
        const char = await createTestCharacter();
        expect(
          ConditionEvaluatorService.evaluate(
            condition,
            withEncumbranceLevel(char, EncumbranceLevel.LIGHT),
          ),
        ).toBe(true);
        expect(
          ConditionEvaluatorService.evaluate(
            condition,
            withEncumbranceLevel(char, EncumbranceLevel.MEDIUM),
          ),
        ).toBe(true);
        expect(
          ConditionEvaluatorService.evaluate(
            condition,
            withEncumbranceLevel(char, EncumbranceLevel.HEAVY),
          ),
        ).toBe(false);
      });

      test('unrecognised maxLoad value rejects the condition', async () => {
        const condition: EffectCondition = {
          type: 'carried_load',
          params: { maxLoad: 'ultralight' },
          description: 'Typo in maxLoad',
        };
        const char = withEncumbranceLevel(await createTestCharacter(), EncumbranceLevel.LIGHT);
        expect(ConditionEvaluatorService.evaluate(condition, char)).toBe(false);
      });
    });

    describe('unrecognised condition types', () => {
      test('weapon_type condition does not throw and passes through (returns true)', async () => {
        const char = await createTestCharacter();
        const condition: EffectCondition = {
          type: 'weapon_type',
          params: { weaponType: 'longsword' },
          description: 'While using a longsword',
        };
        expect(() => ConditionEvaluatorService.evaluate(condition, char)).not.toThrow();
        expect(ConditionEvaluatorService.evaluate(condition, char)).toBe(true);
      });

      test('weapon_group condition does not throw and passes through (returns true)', async () => {
        const char = await createTestCharacter();
        const condition: EffectCondition = {
          type: 'weapon_group',
          params: { group: 'blades_light' },
          description: 'While using a light blade',
        };
        expect(() => ConditionEvaluatorService.evaluate(condition, char)).not.toThrow();
        expect(ConditionEvaluatorService.evaluate(condition, char)).toBe(true);
      });

      test('custom condition does not throw and passes through (returns true)', async () => {
        const char = await createTestCharacter();
        const condition: EffectCondition = {
          type: 'custom',
          params: {},
          description: 'Some custom condition',
        };
        expect(() => ConditionEvaluatorService.evaluate(condition, char)).not.toThrow();
        expect(ConditionEvaluatorService.evaluate(condition, char)).toBe(true);
      });
    });
  });
});
