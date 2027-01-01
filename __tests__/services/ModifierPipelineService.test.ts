import { ModifierPipelineService } from '@services/ModifierPipelineService';
import { FeatRegistryService } from '@services/FeatRegistryService';
import { FlawRegistryService } from '@services/FlawRegistryService';
import { CharacterService } from '@services/CharacterService';
import { GameDataService } from '@services/GameDataService';
import { StaticGameDataConnector } from '@services/StaticGameDataConnector';
import { Size, Alignment, BonusType } from '@/types/base';
import { AbilityScoreMethod } from '@/types/character';
import type { Character } from '@/types';
import type { FeatDefinition } from '@/types/feats';
import type { FlawDefinition } from '@/types/flaws';
import type { Race } from '@/types/race';
import type { Buff } from '@/types/buff';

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

function createTestCharacter(overrides?: {
  str?: number;
  dex?: number;
  con?: number;
  int?: number;
  wis?: number;
  cha?: number;
  className?: string;
}): Promise<Character> {
  return CharacterService.createDefaultCharacter({
    name: 'Test Character',
    race: mockRace,
    selectedClass: overrides?.className ?? 'Fighter',
    abilityScoreMethod: AbilityScoreMethod.PointBuy,
    abilityScores: {
      str: overrides?.str ?? 16,
      dex: overrides?.dex ?? 14,
      con: overrides?.con ?? 13,
      int: overrides?.int ?? 12,
      wis: overrides?.wis ?? 10,
      cha: overrides?.cha ?? 8,
    },
    alignment: Alignment.TrueNeutral,
  });
}

// Test feats registered for pipeline tests
const testFeats: FeatDefinition[] = [
  {
    id: 'lightning_reflexes',
    name: 'Lightning Reflexes',
    description: '+2 Reflex',
    source: 'CRB',
    verificationStatus: 'needs_review' as const,
    types: ['general'],
    prerequisites: [],
    effects: [
      {
        type: 'bonus',
        target: 'save.reflex',
        value: 2,
        bonusType: BonusType.UNTYPED,
        source: 'Lightning Reflexes',
      },
    ],
    activationMode: 'passive',
  },
  {
    id: 'improved_initiative',
    name: 'Improved Initiative',
    description: '+4 init',
    source: 'CRB',
    verificationStatus: 'needs_review' as const,
    types: ['combat'],
    prerequisites: [],
    effects: [
      {
        type: 'bonus',
        target: 'initiative',
        value: 4,
        bonusType: BonusType.UNTYPED,
        source: 'Improved Initiative',
      },
    ],
    activationMode: 'passive',
  },
  {
    id: 'dodge',
    name: 'Dodge',
    description: '+1 dodge AC',
    source: 'CRB',
    verificationStatus: 'needs_review' as const,
    types: ['combat'],
    prerequisites: [{ type: 'ability_score', ability: 'DEX', minimum: 13 }],
    effects: [
      { type: 'bonus', target: 'ac.dodge', value: 1, bonusType: BonusType.DODGE, source: 'Dodge' },
    ],
    activationMode: 'passive',
  },
  {
    id: 'toughness',
    name: 'Toughness',
    description: '+HP',
    source: 'CRB',
    verificationStatus: 'needs_review' as const,
    types: ['general'],
    prerequisites: [],
    effects: [
      {
        type: 'bonus',
        target: 'hp',
        value: 'max(3, level)',
        bonusType: BonusType.UNTYPED,
        source: 'Toughness',
      },
    ],
    activationMode: 'passive',
  },
  {
    id: 'power_attack',
    name: 'Power Attack',
    description: 'Trade attack for damage',
    source: 'CRB',
    verificationStatus: 'needs_review' as const,
    types: ['combat'],
    prerequisites: [
      { type: 'ability_score', ability: 'STR', minimum: 13 },
      { type: 'bab', minimum: 1 },
    ],
    effects: [
      {
        type: 'bonus',
        target: 'attack.melee',
        value: '-(floor(BAB / 4) + 1)',
        bonusType: BonusType.UNTYPED,
        source: 'Power Attack',
        activation: { type: 'toggle', active: false },
      },
      {
        type: 'bonus',
        target: 'damage.melee',
        value: '(floor(BAB / 4) + 1) * 2',
        bonusType: BonusType.UNTYPED,
        source: 'Power Attack',
        activation: { type: 'toggle', active: false },
      },
    ],
    activationMode: 'toggle',
  },
];

describe('ModifierPipelineService', () => {
  beforeEach(() => {
    GameDataService.setConnector(new StaticGameDataConnector());
    FeatRegistryService.clear();
    FeatRegistryService.registerBatch(testFeats);
  });

  afterEach(() => {
    FeatRegistryService.clear();
    FlawRegistryService.clear();
  });

  describe('recalculate', () => {
    test('calculates ability scores correctly', async () => {
      const char = await createTestCharacter({ str: 16, dex: 14, con: 13 });
      const result = ModifierPipelineService.recalculate(char);

      expect(result.abilityScores.str.total).toBe(16);
      expect(result.abilityScores.str.modifier).toBe(3);
      expect(result.abilityScores.dex.total).toBe(14);
      expect(result.abilityScores.dex.modifier).toBe(2);
      expect(result.abilityScores.con.total).toBe(13);
      expect(result.abilityScores.con.modifier).toBe(1);
    });

    test('applies passive feat effects', async () => {
      const char = await createTestCharacter();
      char.feats.feats.push({
        featId: 'lightning_reflexes',
        name: 'Lightning Reflexes',
        source: 'level_1',
        grantedAtLevel: 1,
        active: true,
        choices: {},
      });

      const before = ModifierPipelineService.recalculate(await createTestCharacter());
      const after = ModifierPipelineService.recalculate(char);

      expect(after.combatStats.savingThrows.reflex.misc).toBe(
        before.combatStats.savingThrows.reflex.misc + 2,
      );
    });

    test('applies initiative bonus from feat', async () => {
      const char = await createTestCharacter();
      char.feats.feats.push({
        featId: 'improved_initiative',
        name: 'Improved Initiative',
        source: 'level_1',
        grantedAtLevel: 1,
        active: true,
        choices: {},
      });

      const result = ModifierPipelineService.recalculate(char);
      // Initiative = dexMod + misc; misc should include +4
      expect(result.combatStats.initiative.misc).toBe(4);
    });

    test('applies dodge AC bonus', async () => {
      const char = await createTestCharacter({ dex: 14 });
      char.feats.feats.push({
        featId: 'dodge',
        name: 'Dodge',
        source: 'level_1',
        grantedAtLevel: 1,
        active: true,
        choices: {},
      });

      const result = ModifierPipelineService.recalculate(char);
      expect(result.combatStats.armorClass.dodge).toBe(1);
    });

    test('toggle feat inactive does not apply effects', async () => {
      const char = await createTestCharacter({ str: 16 });
      char.feats.feats.push({
        featId: 'power_attack',
        name: 'Power Attack',
        source: 'level_1',
        grantedAtLevel: 1,
        active: false,
        choices: {},
      });

      const baseline = ModifierPipelineService.recalculate(await createTestCharacter({ str: 16 }));
      const result = ModifierPipelineService.recalculate(char);

      expect(result.combatStats.attackBonuses.meleeTotal).toBe(
        baseline.combatStats.attackBonuses.meleeTotal,
      );
    });

    test('toggle feat active applies effects', async () => {
      const char = await createTestCharacter({ str: 16 });
      char.feats.feats.push({
        featId: 'power_attack',
        name: 'Power Attack',
        source: 'level_1',
        grantedAtLevel: 1,
        active: true,
        choices: {},
      });

      const baseline = ModifierPipelineService.recalculate(await createTestCharacter({ str: 16 }));
      const result = ModifierPipelineService.recalculate(char);

      // Power Attack at BAB 1: -(floor(1/4)+1) = -1 attack
      expect(result.combatStats.attackBonuses.meleeTotal).toBe(
        baseline.combatStats.attackBonuses.meleeTotal - 1,
      );
    });

    test('formula-based HP feat (Toughness) works', async () => {
      const char = await createTestCharacter();
      char.feats.feats.push({
        featId: 'toughness',
        name: 'Toughness',
        source: 'level_1',
        grantedAtLevel: 1,
        active: true,
        choices: {},
      });

      const baseline = ModifierPipelineService.recalculate(await createTestCharacter());
      const result = ModifierPipelineService.recalculate(char);

      // Toughness at level 1: max(3, 1) = 3 bonus HP
      expect(result.combatStats.hitPoints.other).toBe(baseline.combatStats.hitPoints.other + 3);
    });

    test('recalculate is pure (does not mutate input)', async () => {
      const char = await createTestCharacter();
      const originalStr = char.abilityScores.str.total;
      ModifierPipelineService.recalculate(char);
      expect(char.abilityScores.str.total).toBe(originalStr);
    });

    test('calculates BAB and iterative attacks', async () => {
      const char = await createTestCharacter();
      const result = ModifierPipelineService.recalculate(char);

      // Fighter level 1 = BAB +1
      expect(result.combatStats.attackBonuses.baseAttack).toEqual([1]);
    });

    test('calculates saving throws from class progression', async () => {
      const char = await createTestCharacter();
      const result = ModifierPipelineService.recalculate(char);

      // Fighter: Fort Good, Ref Poor, Will Poor
      expect(result.combatStats.savingThrows.fortitude.base).toBeGreaterThan(0);
    });

    test('pipeline bonus lands in misc; manualMisc is not overwritten', async () => {
      // Acceptance criteria from #439: a typed bonus appears as its own row
      // (via getBreakdown) and must NOT also appear in manualMisc.
      const char = await createTestCharacter({ con: 12 }); // CON modifier +1
      char.buffs.push({
        id: 'cloak-resistance',
        name: 'Cloak of Resistance +2',
        source: 'Item',
        bonusType: BonusType.RESISTANCE,
        duration: 0,
        durationType: 'permanent',
        isActive: true,
        effects: [
          {
            type: 'bonus',
            bonusType: BonusType.RESISTANCE,
            target: 'save.all',
            value: 2,
            source: 'Cloak of Resistance +2',
          },
        ],
      } as Buff);

      // Pipeline bonus lands in misc; manualMisc remains 0
      const result = ModifierPipelineService.recalculate(char);
      const fort = result.combatStats.savingThrows.fortitude;
      expect(fort.misc).toBe(2);
      expect(fort.manualMisc).toBe(0);
      // Total = base + CON(+1) + misc(2) + manualMisc(0)
      expect(fort.total).toBe(
        fort.base + fort.ability + fort.magic + fort.misc + fort.manualMisc + fort.temporary,
      );
    });

    test('manualMisc survives pipeline recalculation and is counted once in total', async () => {
      const char = await createTestCharacter({ con: 12 }); // CON modifier +1
      char.buffs.push({
        id: 'cloak-resistance',
        name: 'Cloak of Resistance +2',
        source: 'Item',
        bonusType: BonusType.RESISTANCE,
        duration: 0,
        durationType: 'permanent',
        isActive: true,
        effects: [
          {
            type: 'bonus',
            bonusType: BonusType.RESISTANCE,
            target: 'save.all',
            value: 2,
            source: 'Cloak of Resistance +2',
          },
        ],
      } as Buff);
      char.combatStats.savingThrows.fortitude.manualMisc = 3;

      const result = ModifierPipelineService.recalculate(char);
      const fort = result.combatStats.savingThrows.fortitude;

      // manualMisc was not overwritten
      expect(fort.manualMisc).toBe(3);
      // misc still holds the pipeline resistance bonus
      expect(fort.misc).toBe(2);
      // Total includes both exactly once
      expect(fort.total).toBe(
        fort.base + fort.ability + fort.magic + fort.misc + fort.manualMisc + fort.temporary,
      );
    });
  });

  // Regression coverage for #356. recalculate() runs inside Redux reducers, and
  // Immer discards the entire draft when a recipe throws — so a race document
  // missing its traits array did not merely lose racial effects, it rolled back
  // the loading flag too and left the create-character screen stuck forever.
  //
  // NOTE: await createTestCharacter() passes the module-level mockRace by reference,
  // so these tests detach info.race with a shallow copy before mutating it.
  // Mutating it directly corrupts the fixture for every later test in this file.
  describe('tolerates incomplete race data (#356)', () => {
    test('does not throw when the race has no traits array', async () => {
      const char = await createTestCharacter();
      char.info.race = { ...char.info.race };
      delete (char.info.race as { traits?: unknown }).traits;
      expect(() => ModifierPipelineService.recalculate(char)).not.toThrow();
    });

    test('does not throw when a racial trait has no effects array', async () => {
      const char = await createTestCharacter();
      char.info.race = {
        ...char.info.race,
        traits: [
          { name: 'Partial Trait', description: 'no effects field' },
        ] as unknown as typeof char.info.race.traits,
      };
      expect(() => ModifierPipelineService.recalculate(char)).not.toThrow();
    });

    test('a race with no traits still produces valid derived stats', async () => {
      const char = await createTestCharacter({ str: 16 });
      char.info.race = { ...char.info.race };
      delete (char.info.race as { traits?: unknown }).traits;
      const result = ModifierPipelineService.recalculate(char);
      expect(result.abilityScores.str.total).toBe(16);
    });
  });

  describe('getBreakdown', () => {
    test('returns breakdown for a stat with bonuses', async () => {
      const char = await createTestCharacter();
      char.feats.feats.push({
        featId: 'improved_initiative',
        name: 'Improved Initiative',
        source: 'level_1',
        grantedAtLevel: 1,
        active: true,
        choices: {},
      });

      const breakdown = ModifierPipelineService.getBreakdown(char, 'initiative');
      expect(breakdown.total).toBe(4);
      expect(breakdown.bonuses.length).toBeGreaterThan(0);
      expect(breakdown.bonuses.some((b) => b.source === 'Improved Initiative')).toBe(true);
    });

    test('returns empty breakdown for stat with no bonuses', async () => {
      const char = await createTestCharacter();
      const breakdown = ModifierPipelineService.getBreakdown(char, 'speed.fly');
      expect(breakdown.total).toBe(0);
      expect(breakdown.bonuses).toHaveLength(0);
    });
  });

  describe('recalculate — Date preservation', () => {
    test('keeps lastUpdated a Date across the clone', async () => {
      // The JSON round-trip in recalculate turned Dates into ISO strings, which
      // is how saving crashed the character list (#376).
      const char = await createTestCharacter();
      char.lastUpdated = new Date('2026-08-19T12:00:00.000Z');

      const result = ModifierPipelineService.recalculate(char);

      expect(result.lastUpdated).toBeInstanceOf(Date);
      expect(result.lastUpdated.toISOString()).toBe('2026-08-19T12:00:00.000Z');
    });

    test('keeps createdAt a Date across the clone', async () => {
      const char = await createTestCharacter();
      char.createdAt = new Date('2026-01-02T03:04:05.000Z');

      const result = ModifierPipelineService.recalculate(char);

      expect(result.createdAt).toBeInstanceOf(Date);
    });

    test('leaves the value callable as a Date, which is what the list needs', async () => {
      const char = await createTestCharacter();
      char.lastUpdated = new Date('2026-08-19T12:00:00.000Z');

      const result = ModifierPipelineService.recalculate(char);

      expect(() => result.lastUpdated.toLocaleDateString()).not.toThrow();
    });

    test('tolerates an absent createdAt', async () => {
      const char = await createTestCharacter();
      delete char.createdAt;

      expect(() => ModifierPipelineService.recalculate(char)).not.toThrow();
    });
  });

  describe('stacking rules', () => {
    test('dodge bonuses stack', async () => {
      const char = await createTestCharacter({ dex: 14 });
      // Add Dodge feat and a racial dodge bonus
      char.feats.feats.push({
        featId: 'dodge',
        name: 'Dodge',
        source: 'level_1',
        grantedAtLevel: 1,
        active: true,
        choices: {},
      });
      char.info.race.traits.push({
        name: 'Defensive Training',
        description: 'Dodge bonus to AC',
        effects: [
          {
            type: 'bonus',
            target: 'ac.dodge',
            value: 2,
            bonusType: BonusType.DODGE,
            source: 'Defensive Training',
          },
        ],
      });

      const result = ModifierPipelineService.recalculate(char);
      // Dodge bonuses stack: 1 (Dodge) + 2 (Defensive Training) = 3
      expect(result.combatStats.armorClass.dodge).toBe(3);
    });

    test('typed bonuses take highest only', async () => {
      const char = await createTestCharacter();
      // Add two armor bonuses — only highest should apply
      char.info.race.traits.push({
        name: 'Natural Armor 1',
        description: 'Natural armor bonus',
        effects: [
          {
            type: 'bonus',
            target: 'ac.natural',
            value: 2,
            bonusType: BonusType.NATURAL,
            source: 'Natural Armor 1',
          },
        ],
      });
      char.info.race.traits.push({
        name: 'Natural Armor 2',
        description: 'Natural armor bonus',
        effects: [
          {
            type: 'bonus',
            target: 'ac.natural',
            value: 3,
            bonusType: BonusType.NATURAL,
            source: 'Natural Armor 2',
          },
        ],
      });

      const result = ModifierPipelineService.recalculate(char);
      // Only highest natural armor should apply: 3, not 5
      expect(result.combatStats.armorClass.natural).toBe(3);
    });

    test('morale bonus from two sources takes highest (not stacked)', async () => {
      const char = await createTestCharacter();
      const baseline = ModifierPipelineService.recalculate(await createTestCharacter());

      // Add two morale buffs to attack.all — Bless (+1) and Inspire Courage (+2)
      char.buffs.push({
        id: 'bless',
        name: 'Bless',
        source: 'Cleric',
        bonusType: BonusType.MORALE,
        duration: 10,
        durationType: 'rounds',
        isActive: true,
        effects: [
          {
            type: 'bonus',
            bonusType: BonusType.MORALE,
            target: 'attack.all',
            value: 1,
            source: 'Bless',
          },
        ],
      });
      char.buffs.push({
        id: 'inspire_courage',
        name: 'Inspire Courage',
        source: 'Bard',
        bonusType: BonusType.MORALE,
        duration: 999,
        durationType: 'rounds',
        isActive: true,
        effects: [
          {
            type: 'bonus',
            bonusType: BonusType.MORALE,
            target: 'attack.all',
            value: 2,
            source: 'Inspire Courage',
          },
        ],
      });

      const result = ModifierPipelineService.recalculate(char);
      // Only highest morale bonus should apply: +2, not +3 (1+2)
      expect(result.combatStats.attackBonuses.meleeTotal).toBe(
        baseline.combatStats.attackBonuses.meleeTotal + 2,
      );
    });
  });

  describe('recalculate — level increment slots', () => {
    test('counts allocated +1s toward the ability total', async () => {
      // The UI showed a "Level +1s" row all along; the total ignored it, so
      // CHA 13 base +2 racial +4 template +4 increments displayed as 19, not 23.
      const char = await createTestCharacter({ cha: 13 });
      char.abilityScores.cha.racial = 2;
      char.abilityScores.cha.levelIncrements = 4;

      const result = ModifierPipelineService.recalculate(char);

      expect(result.abilityScores.cha.total).toBe(19);
    });

    test('adds increments on top of pipeline bonuses rather than instead of them', async () => {
      const char = await createTestCharacter({ cha: 13 });
      char.abilityScores.cha.racial = 2;
      char.abilityScores.cha.levelIncrements = 4;
      char.appliedTemplates = [
        {
          templateId: 'paladin-creature',
          name: 'Paladin Creature',
          abilityScoreChanges: [{ ability: 'CHA', change: 4 }],
          appliedAs: 'cr',
          acquisitionType: 'acquired',
          paidTiers: [],
          sourceId: 'paladin-creature',
          sourceRev: 0,
        },
      ];

      const result = ModifierPipelineService.recalculate(char);

      // 13 base + 2 racial + 4 increments + 4 template
      expect(result.abilityScores.cha.total).toBe(23);
      expect(result.abilityScores.cha.modifier).toBe(6);
    });

    test('leaves a score alone when no increments are allocated', async () => {
      const char = await createTestCharacter({ cha: 13 });
      char.abilityScores.cha.levelIncrements = 0;

      const result = ModifierPipelineService.recalculate(char);

      expect(result.abilityScores.cha.total).toBe(13);
    });

    test('carries increments through to the stats derived from the score', async () => {
      // An increment that does not reach AC is not really applied.
      const char = await createTestCharacter({ dex: 14 });
      const before = ModifierPipelineService.recalculate(char);

      char.abilityScores.dex.levelIncrements = 2;
      const after = ModifierPipelineService.recalculate(char);

      expect(after.abilityScores.dex.total).toBe(16);
      expect(after.combatStats.armorClass.dexterity).toBe(
        before.combatStats.armorClass.dexterity + 1,
      );
    });
  });

  describe('BAB progressions', () => {
    test('Rogue (medium BAB) has lower BAB than Fighter (full BAB) at level 1', async () => {
      const fighter = await createTestCharacter({ className: 'Fighter' });
      const rogue = await createTestCharacter({ className: 'Rogue' });
      const recalcFighter = ModifierPipelineService.recalculate(fighter);
      const recalcRogue = ModifierPipelineService.recalculate(rogue);
      // Both level 1: Fighter BAB = 1, Rogue BAB = 0 (floor(1*0.75)=0)
      expect(recalcFighter.classes.baseAttackBonus[0]).toBeGreaterThanOrEqual(
        recalcRogue.classes.baseAttackBonus[0],
      );
    });

    test('Wizard (low BAB) has BAB of 0 at level 1', async () => {
      const wizard = await createTestCharacter({ className: 'Wizard' });
      const result = ModifierPipelineService.recalculate(wizard);
      expect(result.classes.baseAttackBonus[0]).toBe(0);
    });
  });

  describe('collectEquipmentEffects — editorEquipment magic items', () => {
    test('applies ability enhancement bonus from equipped magic item', async () => {
      const char = await createTestCharacter({ cha: 10 });
      char.editorEquipment = [
        {
          id: 'item-1',
          definitionId: 'headband-cha-6',
          collection: 'magicItems',
          name: 'Headband of Alluring Charisma +6',
          slot: 'headband',
          effects: [
            {
              type: 'bonus',
              bonusType: BonusType.ENHANCEMENT,
              target: 'ability.cha',
              value: 6,
              source: 'Headband of Alluring Charisma +6',
            },
          ],
        },
      ];
      const result = ModifierPipelineService.recalculate(char);
      expect(result.abilityScores.cha.total).toBe(16);
    });

    test('populates bonuses.enhancement breakdown for equipped magic item', async () => {
      const char = await createTestCharacter({ int: 10 });
      char.editorEquipment = [
        {
          id: 'item-2',
          definitionId: 'headband-int-6',
          collection: 'magicItems',
          name: 'Headband of Vast Intellect +6',
          slot: 'headband',
          effects: [
            {
              type: 'bonus',
              bonusType: BonusType.ENHANCEMENT,
              target: 'ability.int',
              value: 6,
              source: 'Headband of Vast Intellect +6',
            },
          ],
        },
      ];
      const result = ModifierPipelineService.recalculate(char);
      expect(result.abilityScores.int.bonuses.enhancement).toHaveLength(1);
      expect(result.abilityScores.int.bonuses.enhancement[0].value).toBe(6);
    });

    test('applies effects from orbiting ioun stones (isOrbiting:true, slot:undefined)', async () => {
      const char = await createTestCharacter({ int: 10 });
      char.editorEquipment = [
        {
          id: 'ioun-1',
          collection: 'magicItems',
          name: 'Dusty Rose Prism Ioun Stone',
          isOrbiting: true,
          // slot intentionally absent — ioun stones orbit, not worn in a slot
          effects: [
            {
              type: 'bonus',
              bonusType: BonusType.INSIGHT,
              target: 'ac',
              value: 1,
              source: 'Dusty Rose Prism Ioun Stone',
            },
          ],
        },
      ];
      const result = ModifierPipelineService.recalculate(char);
      expect(result.combatStats.armorClass.misc).toBe(1);
    });

    test('does not apply effects from unequipped (no slot) items', async () => {
      const char = await createTestCharacter({ int: 10 });
      const baseInt = char.abilityScores.int.total;
      char.editorEquipment = [
        {
          id: 'item-3',
          collection: 'magicItems',
          name: 'Headband (carried)',
          effects: [
            {
              type: 'bonus',
              bonusType: BonusType.ENHANCEMENT,
              target: 'ability.int',
              value: 6,
              source: 'Headband',
            },
          ],
        },
      ];
      const result = ModifierPipelineService.recalculate(char);
      expect(result.abilityScores.int.total).toBe(baseInt);
    });

    test('stacks deflection AC from Ring of Protection through pipeline', async () => {
      const char = await createTestCharacter();
      char.editorEquipment = [
        {
          id: 'item-4',
          collection: 'magicItems',
          name: 'Ring of Protection +3',
          slot: 'ring_left',
          effects: [
            {
              type: 'bonus',
              bonusType: BonusType.DEFLECTION,
              target: 'ac.deflection',
              value: 3,
              source: 'Ring of Protection +3',
            },
          ],
        },
      ];
      const result = ModifierPipelineService.recalculate(char);
      expect(result.combatStats.armorClass.deflection).toBe(3);
    });
  });

  describe('collectEquipmentEffects — armor, shields, weapons', () => {
    test('equipped armor with enhancement contributes armor+enhancement to AC', async () => {
      const char = await createTestCharacter();
      char.equipment.armor = [
        { acBonus: 6, enhancement: 1, equipped: true, name: 'Chainmail +1' },
      ] as unknown as typeof char.equipment.armor;
      const result = ModifierPipelineService.recalculate(char);
      expect(result.combatStats.armorClass.armor).toBe(7);
    });

    test('unequipped armor is not counted', async () => {
      const char = await createTestCharacter();
      char.equipment.armor = [
        { acBonus: 6, enhancement: 0, equipped: false, name: 'Chainmail' },
      ] as unknown as typeof char.equipment.armor;
      const result = ModifierPipelineService.recalculate(char);
      expect(result.combatStats.armorClass.armor).toBe(0);
    });

    test('equipped shield with enhancement contributes to AC', async () => {
      const char = await createTestCharacter();
      char.equipment.shields = [
        { acBonus: 2, enhancement: 2, equipped: true, name: 'Heavy Shield +2' },
      ] as unknown as typeof char.equipment.shields;
      const result = ModifierPipelineService.recalculate(char);
      expect(result.combatStats.armorClass.shield).toBe(4);
    });

    test('equipped weapon with enhancement adds to melee attack', async () => {
      const char = await createTestCharacter();
      char.equipment.weapons = [
        { enhancement: 1, equipped: true, masterwork: true, isRanged: false, name: 'Longsword +1' },
      ] as unknown as typeof char.equipment.weapons;
      const baseline = ModifierPipelineService.recalculate(await createTestCharacter());
      const result = ModifierPipelineService.recalculate(char);
      expect(result.combatStats.attackBonuses.meleeTotal).toBe(
        baseline.combatStats.attackBonuses.meleeTotal + 1,
      );
    });

    test('masterwork weapon with no enhancement gives +1 melee attack', async () => {
      const char = await createTestCharacter();
      char.equipment.weapons = [
        {
          enhancement: 0,
          equipped: true,
          masterwork: true,
          isRanged: false,
          name: 'Longsword (masterwork)',
        },
      ] as unknown as typeof char.equipment.weapons;
      const baseline = ModifierPipelineService.recalculate(await createTestCharacter());
      const result = ModifierPipelineService.recalculate(char);
      expect(result.combatStats.attackBonuses.meleeTotal).toBe(
        baseline.combatStats.attackBonuses.meleeTotal + 1,
      );
    });

    test('equipped ranged weapon with enhancement adds to ranged attack', async () => {
      const char = await createTestCharacter();
      char.equipment.weapons = [
        { enhancement: 1, equipped: true, masterwork: true, isRanged: true, name: 'Longbow +1' },
      ] as unknown as typeof char.equipment.weapons;
      const baseline = ModifierPipelineService.recalculate(await createTestCharacter());
      const result = ModifierPipelineService.recalculate(char);
      expect(result.combatStats.attackBonuses.rangedTotal).toBe(
        baseline.combatStats.attackBonuses.rangedTotal + 1,
      );
    });
  });

  describe('collectEquipmentEffects — item-granted feats', () => {
    test('passive granted feat effects appear in computed stats', async () => {
      const char = await createTestCharacter();
      char.editorEquipment = [
        {
          id: 'item-feat-1',
          collection: 'magicItems',
          name: 'Ring of Reflexes',
          slot: 'ring_left',
          grantedFeats: [{ featId: 'lightning_reflexes', choices: {}, active: true }],
        },
      ];
      const baseline = ModifierPipelineService.recalculate(await createTestCharacter());
      const result = ModifierPipelineService.recalculate(char);
      expect(result.combatStats.savingThrows.reflex.total).toBe(
        baseline.combatStats.savingThrows.reflex.total + 2,
      );
    });

    test('toggle granted feat does not apply effects when active is false', async () => {
      const char = await createTestCharacter();
      char.editorEquipment = [
        {
          id: 'item-feat-2',
          collection: 'magicItems',
          name: 'Belt of Power Attack',
          slot: 'belt',
          grantedFeats: [{ featId: 'power_attack', choices: {}, active: false }],
        },
      ];
      const baseline = ModifierPipelineService.recalculate(await createTestCharacter());
      const result = ModifierPipelineService.recalculate(char);
      expect(result.combatStats.attackBonuses.meleeTotal).toBe(
        baseline.combatStats.attackBonuses.meleeTotal,
      );
    });

    test('toggle granted feat applies effects when active is true', async () => {
      const char = await createTestCharacter();
      char.editorEquipment = [
        {
          id: 'item-feat-3',
          collection: 'magicItems',
          name: 'Belt of Power Attack',
          slot: 'belt',
          grantedFeats: [{ featId: 'power_attack', choices: {}, active: true }],
        },
      ];
      const baseline = ModifierPipelineService.recalculate(await createTestCharacter());
      const result = ModifierPipelineService.recalculate(char);
      // Power Attack at BAB 1: -(floor(1/4)+1) = -1 attack penalty
      expect(result.combatStats.attackBonuses.meleeTotal).toBeLessThan(
        baseline.combatStats.attackBonuses.meleeTotal,
      );
    });

    test('granted feat source is set to item.name in ability score breakdowns', async () => {
      const abilityFeat: FeatDefinition = {
        id: 'str_bonus_test',
        name: 'Strength Bonus',
        description: '+2 STR (test)',
        source: 'Test',
        verificationStatus: 'needs_review' as const,
        types: ['general'],
        prerequisites: [],
        effects: [
          {
            type: 'bonus',
            target: 'ability.str',
            value: 2,
            bonusType: BonusType.MORALE,
            source: 'Strength Bonus',
          },
        ],
        activationMode: 'passive',
      };
      FeatRegistryService.register(abilityFeat);

      const itemName = 'Belt of Strength Bonus';
      const char = await createTestCharacter();
      char.editorEquipment = [
        {
          id: 'item-feat-source',
          collection: 'magicItems',
          name: itemName,
          slot: 'belt',
          grantedFeats: [{ featId: 'str_bonus_test', choices: {}, active: true }],
        },
      ];
      const result = ModifierPipelineService.recalculate(char);
      const moraleBonuses = result.abilityScores.str.bonuses.morale ?? [];
      expect(moraleBonuses.length).toBeGreaterThan(0);
      expect(moraleBonuses[0].source).toBe(itemName);
    });

    test('unequipped item (no slot, not orbiting) granted feats do not apply', async () => {
      const char = await createTestCharacter();
      char.editorEquipment = [
        {
          id: 'item-feat-5',
          collection: 'magicItems',
          name: 'Ring (carried)',
          grantedFeats: [{ featId: 'lightning_reflexes', choices: {}, active: true }],
        },
      ];
      const baseline = ModifierPipelineService.recalculate(await createTestCharacter());
      const result = ModifierPipelineService.recalculate(char);
      expect(result.combatStats.savingThrows.reflex.total).toBe(
        baseline.combatStats.savingThrows.reflex.total,
      );
    });

    test('choice placeholder in target is substituted from grant.choices', async () => {
      const choiceFeat: FeatDefinition = {
        id: 'weapon_focus_test',
        name: 'Weapon Focus',
        description: '+1 attack',
        source: 'CRB',
        verificationStatus: 'needs_review' as const,
        types: ['combat'],
        prerequisites: [],
        effects: [
          {
            type: 'bonus',
            target: 'attack.melee',
            value: 1,
            bonusType: BonusType.UNTYPED,
            source: 'Weapon Focus ({weapon})',
          },
        ],
        activationMode: 'passive',
        choices: [{ type: 'weapon', label: 'Weapon', affectsEffects: true }],
      };
      FeatRegistryService.register(choiceFeat);

      const char = await createTestCharacter();
      char.editorEquipment = [
        {
          id: 'item-feat-6',
          collection: 'magicItems',
          name: 'Longsword of Focus',
          slot: 'main_hand',
          grantedFeats: [
            { featId: 'weapon_focus_test', choices: { weapon: 'longsword' }, active: true },
          ],
        },
      ];
      const baseline = ModifierPipelineService.recalculate(await createTestCharacter());
      const result = ModifierPipelineService.recalculate(char);
      expect(result.combatStats.attackBonuses.meleeTotal).toBe(
        baseline.combatStats.attackBonuses.meleeTotal + 1,
      );
    });
  });

  describe('resource pools', () => {
    test('recalculate computes resource pools from class features', async () => {
      const char = await createTestCharacter();
      char.classes.classes[0].classFeatures.push({
        name: 'Rage',
        description: 'Barbarian rage',
        level: 1,
        effects: [],
        resourcePool: {
          id: 'rage',
          name: 'Rage',
          maxFormula: '4 + conMod',
          rechargeOn: 'rest' as const,
          restRecoveryMode: 'full' as const,
        },
      });
      const result = ModifierPipelineService.recalculate(char);
      const ragePool = result.resources.find((p) => p.id === 'rage');
      expect(ragePool).toBeDefined();
      // con 13 → conMod 1; formula: 4 + conMod = 5
      expect(ragePool!.max).toBe(5);
      expect(ragePool!.baseMax).toBe(5);
      expect(ragePool!.current).toBe(5);
    });
  });

  describe('conditions effects', () => {
    test('active condition effects are applied to stats', async () => {
      const char = await createTestCharacter();
      char.conditions.activeConditions.push({
        name: 'Blessed',
        description: 'Morale bonus to attacks',
        effects: [
          {
            type: 'bonus',
            target: 'attack.melee',
            value: 1,
            bonusType: BonusType.MORALE,
            source: 'Blessed',
          },
        ],
      });
      const baseline = ModifierPipelineService.recalculate(await createTestCharacter());
      const result = ModifierPipelineService.recalculate(char);
      expect(result.combatStats.attackBonuses.meleeTotal).toBe(
        baseline.combatStats.attackBonuses.meleeTotal + 1,
      );
    });
  });

  describe('conditional effects — armor_type regression', () => {
    const nimbleFeature = {
      name: 'Nimble',
      description: '+1 dodge AC in light/no armor',
      level: 3,
      effects: [
        {
          type: 'bonus' as const,
          bonusType: BonusType.DODGE,
          target: 'ac.dodge' as const,
          value: 1,
          source: 'Nimble',
          condition: {
            type: 'armor_type' as const,
            params: { maxArmor: 'light' },
            description: 'While wearing light or no armor',
          },
        },
      ],
    };

    test('armor_type condition applies when character is unarmored', async () => {
      const baseline = await createTestCharacter();
      baseline.equipment.armor = [];
      const baselineDodge =
        ModifierPipelineService.recalculate(baseline).combatStats.armorClass.dodge;

      const char = await createTestCharacter();
      char.equipment.armor = [];
      char.classes.classes[0].classFeatures.push(nimbleFeature);

      const result = ModifierPipelineService.recalculate(char);
      expect(result.combatStats.armorClass.dodge).toBe(baselineDodge + 1);
    });

    test('armor_type condition does not apply when character wears medium armor', async () => {
      const mediumArmor = [
        {
          acBonus: 5,
          enhancement: 0,
          equipped: true,
          type: 'medium',
          name: 'Chainmail',
        } as unknown as Awaited<ReturnType<typeof createTestCharacter>>['equipment']['armor'][0],
      ];

      const baseline = await createTestCharacter();
      baseline.equipment.armor = mediumArmor;
      const baselineDodge =
        ModifierPipelineService.recalculate(baseline).combatStats.armorClass.dodge;

      const char = await createTestCharacter();
      char.equipment.armor = mediumArmor;
      char.classes.classes[0].classFeatures.push(nimbleFeature);

      const result = ModifierPipelineService.recalculate(char);
      expect(result.combatStats.armorClass.dodge).toBe(baselineDodge);
    });

    test('armor_type condition does not apply when character wears heavy armor', async () => {
      const heavyArmor = [
        {
          acBonus: 8,
          enhancement: 0,
          equipped: true,
          type: 'heavy',
          name: 'Full Plate',
        } as unknown as Awaited<ReturnType<typeof createTestCharacter>>['equipment']['armor'][0],
      ];

      const baseline = await createTestCharacter();
      baseline.equipment.armor = heavyArmor;
      const baselineDodge =
        ModifierPipelineService.recalculate(baseline).combatStats.armorClass.dodge;

      const char = await createTestCharacter();
      char.equipment.armor = heavyArmor;
      char.classes.classes[0].classFeatures.push(nimbleFeature);

      const result = ModifierPipelineService.recalculate(char);
      expect(result.combatStats.armorClass.dodge).toBe(baselineDodge);
    });
  });

  describe('conditions array — multi-condition AND gating', () => {
    const fleetFeature = {
      name: 'Fleet',
      description: '+5 ft speed in light armor and light load',
      level: 1,
      effects: [
        {
          type: 'bonus' as const,
          bonusType: BonusType.UNTYPED,
          target: 'speed.base' as const,
          value: 5,
          source: 'Fleet',
          conditions: [
            {
              type: 'armor_type' as const,
              params: { maxArmor: 'light' },
              description: 'While wearing light or no armor',
            },
            {
              type: 'carried_load' as const,
              params: { maxLoad: 'light' },
              description: 'While carrying at most a light load',
            },
          ],
        },
      ],
    };

    test('applies when both conditions pass (unarmored, light load)', async () => {
      const baseline = await createTestCharacter();
      baseline.equipment.armor = [];
      baseline.equipment.encumbranceLevel = undefined;
      const baseSpeed = ModifierPipelineService.recalculate(baseline).combatStats.movement.current;

      const char = await createTestCharacter();
      char.equipment.armor = [];
      char.equipment.encumbranceLevel = undefined;
      char.classes.classes[0].classFeatures.push(fleetFeature);

      const result = ModifierPipelineService.recalculate(char);
      expect(result.combatStats.movement.current).toBe(baseSpeed + 5);
    });

    test('does not apply when armor condition fails (medium armor)', async () => {
      const mediumArmor = [
        {
          acBonus: 5,
          enhancement: 0,
          equipped: true,
          type: 'medium',
          name: 'Chainmail',
        } as unknown as Awaited<ReturnType<typeof createTestCharacter>>['equipment']['armor'][0],
      ];

      const baseline = await createTestCharacter();
      baseline.equipment.armor = mediumArmor;
      baseline.equipment.encumbranceLevel = undefined;
      const baseSpeed = ModifierPipelineService.recalculate(baseline).combatStats.movement.current;

      const char = await createTestCharacter();
      char.equipment.armor = mediumArmor;
      char.equipment.encumbranceLevel = undefined;
      char.classes.classes[0].classFeatures.push(fleetFeature);

      const result = ModifierPipelineService.recalculate(char);
      expect(result.combatStats.movement.current).toBe(baseSpeed);
    });

    test('does not apply when load condition fails (medium load)', async () => {
      const { EncumbranceLevel } = await import('@/types/equipment');

      const baseline = await createTestCharacter();
      baseline.equipment.armor = [];
      baseline.equipment.encumbranceLevel = EncumbranceLevel.MEDIUM;
      const baseSpeed = ModifierPipelineService.recalculate(baseline).combatStats.movement.current;

      const char = await createTestCharacter();
      char.equipment.armor = [];
      char.equipment.encumbranceLevel = EncumbranceLevel.MEDIUM;
      char.classes.classes[0].classFeatures.push(fleetFeature);

      const result = ModifierPipelineService.recalculate(char);
      expect(result.combatStats.movement.current).toBe(baseSpeed);
    });

    test('conditional flag is true when conditions array is present', async () => {
      const char = await createTestCharacter();
      char.equipment.armor = [];
      char.equipment.encumbranceLevel = undefined;
      char.classes.classes[0].classFeatures.push(fleetFeature);

      const breakdown = ModifierPipelineService.getBreakdown(char, 'speed.base');
      const fleetEntry = breakdown.bonuses.find((b) => b.source === 'Fleet');
      expect(fleetEntry?.conditional).toBe(true);
    });
  });

  describe('flaw effects', () => {
    const meleeFlawDef: FlawDefinition = {
      id: 'melee_penalty_flaw',
      name: 'Melee Penalty Flaw',
      description: '-2 penalty to melee attacks',
      source: 'test',
      effects: [
        {
          type: 'bonus',
          target: 'attack.melee',
          value: -2,
          bonusType: BonusType.UNTYPED,
          source: 'Melee Penalty Flaw',
        },
      ],
    };

    test('equipped flaw effects are applied to stats', async () => {
      FlawRegistryService.register(meleeFlawDef);
      const char = await createTestCharacter();
      char.flaws.flaws.push({ flawId: 'melee_penalty_flaw', name: 'Melee Penalty Flaw' });
      const baseline = ModifierPipelineService.recalculate(await createTestCharacter());
      const result = ModifierPipelineService.recalculate(char);
      expect(result.combatStats.attackBonuses.meleeTotal).toBe(
        baseline.combatStats.attackBonuses.meleeTotal - 2,
      );
    });

    test('flaw with no registry entry is silently skipped', async () => {
      const char = await createTestCharacter();
      char.flaws.flaws.push({ flawId: 'unknown_flaw', name: 'Unknown Flaw' });
      const baseline = ModifierPipelineService.recalculate(await createTestCharacter());
      const result = ModifierPipelineService.recalculate(char);
      expect(result.combatStats.attackBonuses.meleeTotal).toBe(
        baseline.combatStats.attackBonuses.meleeTotal,
      );
    });
  });

  describe('getBreakdown — typed bonus stacking', () => {
    test('applies best-of stacking for typed (non-DODGE, non-UNTYPED) bonuses', async () => {
      // Register a feat with a MORALE bonus so the reduce path in getBreakdown is exercised
      const moraleWillFeat: FeatDefinition = {
        id: 'indomitable_will',
        name: 'Indomitable Will',
        description: '+2 morale to Will',
        source: 'CRB',
        verificationStatus: 'needs_review' as const,
        types: ['general'],
        prerequisites: [],
        effects: [
          {
            type: 'bonus',
            target: 'save.will',
            value: 2,
            bonusType: BonusType.MORALE,
            source: 'Indomitable Will',
          },
        ],
        activationMode: 'passive',
      };
      FeatRegistryService.registerBatch([...testFeats, moraleWillFeat]);

      const char = await createTestCharacter();
      char.feats.feats.push({
        featId: 'indomitable_will',
        name: 'Indomitable Will',
        source: 'level_1',
        grantedAtLevel: 1,
        active: true,
        choices: {},
      });

      // Add a lower MORALE bonus; stacking rules should keep only the higher (+2)
      char.buffs.push({
        id: 'heroism',
        name: 'Heroism',
        source: 'Wizard',
        bonusType: BonusType.MORALE,
        duration: 10,
        durationType: 'rounds',
        isActive: true,
        effects: [
          {
            type: 'bonus',
            bonusType: BonusType.MORALE,
            target: 'save.will',
            value: 1,
            source: 'Heroism',
          },
        ],
      });

      const breakdown = ModifierPipelineService.getBreakdown(char, 'save.will');
      expect(breakdown.bonuses.some((b) => b.source === 'Indomitable Will')).toBe(true);
      expect(breakdown.bonuses.find((b) => b.source === 'Indomitable Will')?.stacked).toBe(true);
      expect(breakdown.bonuses.find((b) => b.source === 'Heroism')?.stacked).toBe(false);
    });
  });

  describe('recalculate — maximum hit points', () => {
    async function rogueAtLevel(level: number, dice: number[]): Promise<Character> {
      const char = await createTestCharacter({ con: 12, className: 'Rogue' });
      char.classes.classes = [
        {
          ...char.classes.classes[0],
          name: 'Rogue',
          level,
          hitDieSize: 8,
          hitDieResults: dice,
        },
      ];
      char.classes.totalLevel = level;
      return char;
    }

    // A +4 Constitution belt, expressed the way the app actually models one:
    // an effect the pipeline resolves, not a number written onto the score.
    function conBelt(): Buff {
      return {
        id: 'con-belt',
        name: 'Belt of Mighty Constitution +4',
        source: 'Item',
        bonusType: BonusType.ENHANCEMENT,
        duration: 0,
        durationType: 'permanent' as const,
        isActive: true,
        effects: [
          {
            type: 'bonus' as const,
            bonusType: BonusType.ENHANCEMENT,
            target: 'ability.con',
            value: 4,
            source: 'Belt of Mighty Constitution +4',
          },
        ],
      };
    }

    test('sums the per-level hit die values into base HP', async () => {
      const char = await rogueAtLevel(3, [8, 5, 4]);
      const result = ModifierPipelineService.recalculate(char);
      expect(result.combatStats.hitPoints.base).toBe(17);
    });

    test('applies the Constitution modifier once per Hit Die', async () => {
      // CON 12 → +1, three levels → +3.
      const char = await rogueAtLevel(3, [8, 5, 4]);
      const result = ModifierPipelineService.recalculate(char);
      expect(result.combatStats.hitPoints.constitution).toBe(3);
      expect(result.combatStats.hitPoints.max).toBe(20);
    });

    test('raises max HP retroactively when the Constitution modifier goes up', async () => {
      // Doug's worked example: 20 HP at CON 12, then a +4 CON belt takes the
      // modifier from +1 to +3, worth another 2 HP on each of 3 Hit Dice.
      const char = await rogueAtLevel(3, [8, 5, 4]);
      const before = ModifierPipelineService.recalculate(char);
      expect(before.combatStats.hitPoints.max).toBe(20);

      before.buffs.push(conBelt());
      const after = ModifierPipelineService.recalculate(before);

      expect(after.abilityScores.con.tempModifier).toBe(3);
      expect(after.combatStats.hitPoints.constitution).toBe(9);
      expect(after.combatStats.hitPoints.max).toBe(26);
    });

    test('gives back the HP when the Constitution boost is removed', async () => {
      const char = await rogueAtLevel(3, [8, 5, 4]);
      char.buffs.push(conBelt());
      const boosted = ModifierPipelineService.recalculate(char);
      expect(boosted.combatStats.hitPoints.max).toBe(26);

      boosted.buffs = boosted.buffs.filter((b) => b.id !== 'con-belt');
      const removed = ModifierPipelineService.recalculate(boosted);
      expect(removed.combatStats.hitPoints.max).toBe(20);
    });

    test('never falls below one HP per Hit Die', async () => {
      const char = await rogueAtLevel(4, [1, 1, 1, 1]);
      char.abilityScores.con.base = 4; // -3 modifier
      const result = ModifierPipelineService.recalculate(char);
      expect(result.combatStats.hitPoints.max).toBe(4);
    });

    test('honours a manual max HP override', async () => {
      const char = await rogueAtLevel(3, [8, 5, 4]);
      char.combatStats.hitPoints.manualMax = 99;
      const result = ModifierPipelineService.recalculate(char);
      expect(result.combatStats.hitPoints.max).toBe(99);
    });

    test('an override does not erase the calculated components', async () => {
      // The user has to be able to see what they would revert to.
      const char = await rogueAtLevel(3, [8, 5, 4]);
      char.combatStats.hitPoints.manualMax = 99;
      const result = ModifierPipelineService.recalculate(char);
      expect(result.combatStats.hitPoints.base).toBe(17);
      expect(result.combatStats.hitPoints.constitution).toBe(3);
    });

    test('clearing the override returns to the calculated value', async () => {
      const char = await rogueAtLevel(3, [8, 5, 4]);
      char.combatStats.hitPoints.manualMax = 99;
      const overridden = ModifierPipelineService.recalculate(char);
      expect(overridden.combatStats.hitPoints.max).toBe(99);

      overridden.combatStats.hitPoints.manualMax = null;
      const reverted = ModifierPipelineService.recalculate(overridden);
      expect(reverted.combatStats.hitPoints.max).toBe(20);
    });

    test('does not overwrite hitPoints.other, which effects own', async () => {
      // The Max HP box used to write here, and the pipeline reset it every pass.
      const char = await rogueAtLevel(3, [8, 5, 4]);
      char.combatStats.hitPoints.other = 42;
      const result = ModifierPipelineService.recalculate(char);
      expect(result.combatStats.hitPoints.other).toBe(0);
      expect(result.combatStats.hitPoints.max).toBe(20);
    });

    test('seeds a fresh character at full health', async () => {
      const char = await rogueAtLevel(3, [8, 5, 4]);
      const result = ModifierPipelineService.recalculate(char);
      expect(result.combatStats.hitPoints.current).toBe(20);
      expect(result.combatStats.hitPoints.currentInitialized).toBe(true);
    });

    test('leaves a character with no levels un-seeded', async () => {
      // calculatedMax special-cases totalHD === 0, so max stays 0 and the
      // seeding branch must not fire. Otherwise a half-built character would
      // be marked initialized at 0 HP, and the real seed would never happen
      // once levels were added.
      const char = await rogueAtLevel(0, []);
      const result = ModifierPipelineService.recalculate(char);
      expect(result.combatStats.hitPoints.max).toBe(0);
      expect(result.combatStats.hitPoints.current).toBe(0);
      expect(result.combatStats.hitPoints.currentInitialized).toBe(false);
    });

    test('keeps a deliberately entered current HP below maximum', async () => {
      const char = await rogueAtLevel(3, [8, 5, 4]);
      char.combatStats.hitPoints.current = 7;
      char.combatStats.hitPoints.currentInitialized = true;
      const result = ModifierPipelineService.recalculate(char);
      expect(result.combatStats.hitPoints.current).toBe(7);
    });

    test('keeps a character recorded at 0 current HP', async () => {
      // The old rule read 0 as "unset" and snapped the character back to full,
      // which made a downed character impossible to record.
      const char = await rogueAtLevel(3, [8, 5, 4]);
      char.combatStats.hitPoints.current = 0;
      char.combatStats.hitPoints.currentInitialized = true;
      const result = ModifierPipelineService.recalculate(char);
      expect(result.combatStats.hitPoints.current).toBe(0);
    });

    test('raises current HP by the same amount maximum rises', async () => {
      // Editing Constitution or a hit die moved max while current sat still, so
      // a character quietly drifted further from full every time the build
      // changed. In Pathfinder both ends move together.
      const char = await rogueAtLevel(3, [8, 5, 4]);
      const seeded = ModifierPipelineService.recalculate(char);
      expect(seeded.combatStats.hitPoints.max).toBe(20);

      // Take 8 damage, then put on a +4 Constitution belt (+2 per Hit Die).
      seeded.combatStats.hitPoints.current = 12;
      seeded.buffs.push(conBelt());
      const after = ModifierPipelineService.recalculate(seeded);

      expect(after.combatStats.hitPoints.max).toBe(26);
      expect(after.combatStats.hitPoints.current).toBe(18);
    });

    test('lowers current HP by the same amount maximum falls', async () => {
      const char = await rogueAtLevel(3, [8, 5, 4]);
      char.buffs.push(conBelt());
      const boosted = ModifierPipelineService.recalculate(char);
      expect(boosted.combatStats.hitPoints.max).toBe(26);

      boosted.combatStats.hitPoints.current = 18;
      boosted.buffs = boosted.buffs.filter((b) => b.id !== 'con-belt');
      const removed = ModifierPipelineService.recalculate(boosted);

      expect(removed.combatStats.hitPoints.max).toBe(20);
      expect(removed.combatStats.hitPoints.current).toBe(12);
    });

    test('does not heal a wounded character to full when maximum rises', async () => {
      const char = await rogueAtLevel(3, [8, 5, 4]);
      const seeded = ModifierPipelineService.recalculate(char);
      seeded.combatStats.hitPoints.current = 3;
      seeded.buffs.push(conBelt());

      const after = ModifierPipelineService.recalculate(seeded);

      expect(after.combatStats.hitPoints.current).toBe(9);
      expect(after.combatStats.hitPoints.current).toBeLessThan(after.combatStats.hitPoints.max);
    });

    test('never drives current HP below zero when maximum falls hard', async () => {
      const char = await rogueAtLevel(3, [8, 5, 4]);
      char.buffs.push(conBelt());
      const boosted = ModifierPipelineService.recalculate(char);
      boosted.combatStats.hitPoints.current = 1;
      boosted.buffs = boosted.buffs.filter((b) => b.id !== 'con-belt');

      const removed = ModifierPipelineService.recalculate(boosted);

      expect(removed.combatStats.hitPoints.current).toBe(0);
    });

    test('leaves current HP alone when maximum does not move', async () => {
      const char = await rogueAtLevel(3, [8, 5, 4]);
      const seeded = ModifierPipelineService.recalculate(char);
      seeded.combatStats.hitPoints.current = 7;

      const again = ModifierPipelineService.recalculate(seeded);

      expect(again.combatStats.hitPoints.current).toBe(7);
    });

    test('clamps current HP down when maximum falls', async () => {
      const char = await rogueAtLevel(3, [8, 5, 4]);
      char.combatStats.hitPoints.current = 20;
      char.combatStats.hitPoints.currentInitialized = true;
      char.combatStats.hitPoints.manualMax = 12;
      const result = ModifierPipelineService.recalculate(char);
      expect(result.combatStats.hitPoints.current).toBe(12);
    });

    test('tolerates a class entry with no hitDieResults array', async () => {
      const char = await rogueAtLevel(3, [8, 5, 4]);
      delete (char.classes.classes[0] as { hitDieResults?: number[] }).hitDieResults;
      expect(() => ModifierPipelineService.recalculate(char)).not.toThrow();
    });
  });

  describe('recalculate — current hit points survive a recalculate', () => {
    // Once a session writes its result back to the character, the pipeline must
    // treat that number as authoritative. Reseeding it from max would silently
    // heal a wounded character on the next recalculate (#400).
    it('leaves a deliberately set current HP alone', async () => {
      const char = await createTestCharacter({ con: 12 });
      char.combatStats.hitPoints.currentInitialized = true;
      char.combatStats.hitPoints.current = 12;
      char.combatStats.hitPoints.manualMax = 40;

      const result = ModifierPipelineService.recalculate(char);

      expect(result.combatStats.hitPoints.max).toBe(40);
      expect(result.combatStats.hitPoints.current).toBe(12);
    });

    it('still seeds a character that has never had current HP set', async () => {
      const char = await createTestCharacter({ con: 12 });
      char.combatStats.hitPoints.currentInitialized = false;
      char.combatStats.hitPoints.current = 0;
      char.combatStats.hitPoints.manualMax = 40;

      const result = ModifierPipelineService.recalculate(char);

      expect(result.combatStats.hitPoints.current).toBe(40);
      expect(result.combatStats.hitPoints.currentInitialized).toBe(true);
    });
  });

  describe('recalculate — favored class HP bonus', () => {
    test('includes HP favored class bonus in hitPoints.favoredClass', async () => {
      const char = await createTestCharacter();
      char.classes.favoredClassBonuses = [{ className: 'Fighter', bonusType: 'HP', value: 3 }];
      const result = ModifierPipelineService.recalculate(char);
      expect(result.combatStats.hitPoints.favoredClass).toBe(3);
    });

    test('counts the per-level hp selections the UI actually writes', async () => {
      // setFavoredClassBonuses stores these on the class entry. The pipeline was
      // reading classes.favoredClassBonuses, a top-level aggregate nothing
      // writes, so picking "+1 hit point" moved nothing.
      const char = await createTestCharacter();
      char.classes.classes[0].favoredClassBonuses = [
        { level: 1, type: 'hp' },
        { level: 2, type: 'hp' },
        { level: 3, type: 'skill' },
      ];

      const result = ModifierPipelineService.recalculate(char);

      expect(result.combatStats.hitPoints.favoredClass).toBe(2);
    });

    test('sums hp selections across every class entry', async () => {
      const char = await createTestCharacter();
      const base = char.classes.classes[0];
      char.classes.classes = [
        { ...base, name: 'Rogue (Unchained)', favoredClassBonuses: [{ level: 1, type: 'hp' }] },
        { ...base, name: 'Cavalier', favoredClassBonuses: [{ level: 1, type: 'hp' }] },
      ];

      const result = ModifierPipelineService.recalculate(char);

      expect(result.combatStats.hitPoints.favoredClass).toBe(2);
    });

    test('ignores skill and alternate selections', async () => {
      const char = await createTestCharacter();
      char.classes.classes[0].favoredClassBonuses = [
        { level: 1, type: 'skill' },
        { level: 2, type: 'alternate', optionId: 'rogue-gnome-1' },
      ];

      const result = ModifierPipelineService.recalculate(char);

      expect(result.combatStats.hitPoints.favoredClass).toBe(0);
    });

    test('carries the favored class hp through to maximum HP', async () => {
      // A bonus that does not reach max HP has not been applied.
      const char = await createTestCharacter();
      const before = ModifierPipelineService.recalculate(char);
      const beforeMax =
        before.combatStats.hitPoints.base +
        before.combatStats.hitPoints.constitution +
        before.combatStats.hitPoints.favoredClass +
        before.combatStats.hitPoints.other;

      char.classes.classes[0].favoredClassBonuses = [{ level: 1, type: 'hp' }];
      const after = ModifierPipelineService.recalculate(char);
      const afterMax =
        after.combatStats.hitPoints.base +
        after.combatStats.hitPoints.constitution +
        after.combatStats.hitPoints.favoredClass +
        after.combatStats.hitPoints.other;

      expect(afterMax).toBe(beforeMax + 1);
    });

    test('ignores non-HP favored class bonuses', async () => {
      const char = await createTestCharacter();
      char.classes.favoredClassBonuses = [
        { className: 'Fighter', bonusType: 'skill_rank', value: 1 },
      ];
      const result = ModifierPipelineService.recalculate(char);
      expect(result.combatStats.hitPoints.favoredClass).toBe(0);
    });
  });

  describe('manualFeatureBonuses', () => {
    test('a manual feature bonus reaches the derived stat', async () => {
      const char = await createTestCharacter();
      const before = ModifierPipelineService.recalculate(char);
      const baseWill = before.combatStats.savingThrows.will.total;

      char.manualFeatureBonuses = [
        {
          classEntryId: 'fighter',
          featureName: 'Bravery',
          bonusType: BonusType.MORALE,
          target: 'save.will',
          value: 2,
        },
      ];

      const after = ModifierPipelineService.recalculate(char);
      expect(after.combatStats.savingThrows.will.total).toBe(baseWill + 2);
    });

    test('manual feature bonus appears in the breakdown with feature name as source', async () => {
      const char = await createTestCharacter();
      char.manualFeatureBonuses = [
        {
          classEntryId: 'fighter',
          featureName: 'Bravery',
          bonusType: BonusType.MORALE,
          target: 'save.will',
          value: 2,
        },
      ];

      const breakdown = ModifierPipelineService.getBreakdown(char, 'save.will');
      const contribution = breakdown.bonuses.find((b) => b.source === 'Bravery');
      expect(contribution).toBeDefined();
      expect(contribution?.value).toBe(2);
    });

    test('two manual feature bonuses of different types both contribute', async () => {
      const char = await createTestCharacter();
      const before = ModifierPipelineService.recalculate(char);
      const baseInit = before.combatStats.initiative.total;

      char.manualFeatureBonuses = [
        {
          classEntryId: 'fighter',
          featureName: 'Combat Expertise',
          bonusType: BonusType.INSIGHT,
          target: 'initiative',
          value: 1,
        },
        {
          classEntryId: 'fighter',
          featureName: 'Weapon Training',
          bonusType: BonusType.MORALE,
          target: 'initiative',
          value: 2,
        },
      ];

      const after = ModifierPipelineService.recalculate(char);
      expect(after.combatStats.initiative.total).toBe(baseInit + 3);
    });

    test('character with no manualFeatureBonuses field recalculates without error', async () => {
      const char = await createTestCharacter();
      delete (char as Partial<typeof char>).manualFeatureBonuses;
      expect(() => ModifierPipelineService.recalculate(char)).not.toThrow();
    });

    test('bonus with featureLevel is suppressed when entry level drops below featureLevel', async () => {
      const char = await createTestCharacter();
      const cls = char.classes.classes[0];
      const entryId = cls.id ?? cls.name;

      cls.level = 5;
      char.manualFeatureBonuses = [
        {
          classEntryId: entryId,
          featureName: 'Bravery',
          featureLevel: 5,
          bonusType: BonusType.MORALE,
          target: 'save.will',
          value: 2,
        },
      ];

      // At level 5: bonus source appears in breakdown
      const level5Breakdown = ModifierPipelineService.getBreakdown(char, 'save.will');
      expect(level5Breakdown.bonuses.find((b) => b.source === 'Bravery')).toBeDefined();

      // Drop to level 4: bonus is suppressed; stored value is retained
      cls.level = 4;
      const level4Breakdown = ModifierPipelineService.getBreakdown(char, 'save.will');
      expect(level4Breakdown.bonuses.find((b) => b.source === 'Bravery')).toBeUndefined();
      expect(char.manualFeatureBonuses?.[0].value).toBe(2);

      // Raise back to level 5: stored value reapplies automatically
      cls.level = 5;
      const restoredBreakdown = ModifierPipelineService.getBreakdown(char, 'save.will');
      expect(restoredBreakdown.bonuses.find((b) => b.source === 'Bravery')).toBeDefined();
    });

    test('bonus without featureLevel always applies (backward compat)', async () => {
      const char = await createTestCharacter();
      const cls = char.classes.classes[0];
      const entryId = cls.id ?? cls.name;

      cls.level = 1;
      char.manualFeatureBonuses = [
        {
          classEntryId: entryId,
          featureName: 'Weapon Training',
          bonusType: BonusType.UNTYPED,
          target: 'attack.melee',
          value: 1,
        },
      ];

      const breakdown = ModifierPipelineService.getBreakdown(char, 'attack.melee');
      expect(breakdown.bonuses.find((b) => b.source === 'Weapon Training')).toBeDefined();
    });
  });

  describe('getBreakdown: verificationStatus and conditionality', () => {
    test('class feature with needs_review stamps verificationStatus on breakdown entry', async () => {
      const char = await createTestCharacter();
      char.classes.classes[0].classFeatures.push({
        name: 'Unreviewed Feature',
        description: 'A machine-generated class feature',
        level: 1,
        verificationStatus: 'needs_review',
        effects: [
          {
            type: 'bonus',
            target: 'save.will',
            value: 2,
            bonusType: BonusType.UNTYPED,
            source: 'Unreviewed Feature',
          },
        ],
      });

      const breakdown = ModifierPipelineService.getBreakdown(char, 'save.will');
      const entry = breakdown.bonuses.find((b) => b.source === 'Unreviewed Feature');
      expect(entry).toBeDefined();
      expect(entry?.verificationStatus).toBe('needs_review');
    });

    test('class feature with verified status has verificationStatus: verified on breakdown entry', async () => {
      const char = await createTestCharacter();
      char.classes.classes[0].classFeatures.push({
        name: 'Verified Feature',
        description: 'A human-reviewed class feature',
        level: 1,
        verificationStatus: 'verified',
        effects: [
          {
            type: 'bonus',
            target: 'save.will',
            value: 1,
            bonusType: BonusType.UNTYPED,
            source: 'Verified Feature',
          },
        ],
      });

      const breakdown = ModifierPipelineService.getBreakdown(char, 'save.will');
      const entry = breakdown.bonuses.find((b) => b.source === 'Verified Feature');
      expect(entry).toBeDefined();
      expect(entry?.verificationStatus).toBe('verified');
    });

    test('class feature without verificationStatus has undefined verificationStatus on breakdown entry', async () => {
      const char = await createTestCharacter();
      char.classes.classes[0].classFeatures.push({
        name: 'Legacy Feature',
        description: 'No verificationStatus set',
        level: 1,
        effects: [
          {
            type: 'bonus',
            target: 'save.will',
            value: 1,
            bonusType: BonusType.UNTYPED,
            source: 'Legacy Feature',
          },
        ],
      });

      const breakdown = ModifierPipelineService.getBreakdown(char, 'save.will');
      const entry = breakdown.bonuses.find((b) => b.source === 'Legacy Feature');
      expect(entry).toBeDefined();
      expect(entry?.verificationStatus).toBeUndefined();
    });

    test('effect with a non-always condition has conditional: true', async () => {
      const char = await createTestCharacter();
      char.classes.classes[0].classFeatures.push({
        name: 'Flanking Feature',
        description: 'Bonus when flanking',
        level: 1,
        effects: [
          {
            type: 'bonus',
            target: 'attack.melee',
            value: 2,
            bonusType: BonusType.UNTYPED,
            source: 'Flanking Feature',
            condition: {
              type: 'custom',
              params: {},
              description: 'when flanking',
            },
          },
        ],
      });

      const breakdown = ModifierPipelineService.getBreakdown(char, 'attack.melee');
      const entry = breakdown.bonuses.find((b) => b.source === 'Flanking Feature');
      expect(entry).toBeDefined();
      expect(entry?.conditional).toBe(true);
    });

    test('effect without a condition has conditional: false', async () => {
      const char = await createTestCharacter();
      char.classes.classes[0].classFeatures.push({
        name: 'Always On Feature',
        description: 'Always active',
        level: 1,
        effects: [
          {
            type: 'bonus',
            target: 'attack.melee',
            value: 1,
            bonusType: BonusType.ENHANCEMENT,
            source: 'Always On Feature',
          },
        ],
      });

      const breakdown = ModifierPipelineService.getBreakdown(char, 'attack.melee');
      const entry = breakdown.bonuses.find((b) => b.source === 'Always On Feature');
      expect(entry).toBeDefined();
      expect(entry?.conditional).toBe(false);
    });

    test('feat verificationStatus is stamped onto breakdown entry', async () => {
      const char = await createTestCharacter();
      char.feats.feats.push({
        featId: 'lightning_reflexes',
        name: 'Lightning Reflexes',
        source: 'level_1',
        grantedAtLevel: 1,
        active: true,
        choices: {},
      });

      const breakdown = ModifierPipelineService.getBreakdown(char, 'save.reflex');
      const entry = breakdown.bonuses.find((b) => b.source === 'Lightning Reflexes');
      expect(entry).toBeDefined();
      expect(entry?.verificationStatus).toBe('needs_review');
    });

    test('racial trait effect has undefined verificationStatus (unchanged behaviour)', async () => {
      const char = await createTestCharacter();
      char.info.race.traits.push({
        name: 'Stonecunning',
        description: 'Racial perception bonus',
        effects: [
          {
            type: 'bonus',
            target: 'skill.perception',
            value: 2,
            bonusType: BonusType.RACIAL,
            source: 'Stonecunning',
          },
        ],
      });

      const breakdown = ModifierPipelineService.getBreakdown(char, 'skill.perception');
      const entry = breakdown.bonuses.find((b) => b.source === 'Stonecunning');
      expect(entry).toBeDefined();
      expect(entry?.verificationStatus).toBeUndefined();
      expect(entry?.conditional).toBe(false);
    });
  });
});
